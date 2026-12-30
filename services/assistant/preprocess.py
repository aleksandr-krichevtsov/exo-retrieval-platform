"""Processing of the user's text before it reaches a model, and of untrusted text (passages, tool results) before it
is shown to a model.

Input side (the user's message):
    normalise()          Unicode NFC, control and zero-width characters removed, empty and over-long messages refused
    detect_language()    "ru", "en" or "und" (script and stop-word based; the answer follows the user's language)
    classify_intent()    rule-based request type (used to pick a prompt template and as a metrics label)
    check_toxicity()     lexical filter for abuse (a second layer: the model's own safety settings are the first)
    scan_injection()     prompt-injection patterns -> score -> allow / neutralise / block
    TypoCorrector        conservative correction of single-letter typos in domain terms (reported to the user)

Untrusted side (retrieved passages, tool results, uploaded documents):
    sanitize_untrusted() neutralises delimiters and removes instruction-like sentences; returns what it found

None of this is a guarantee. Pattern filters are bypassed by anyone who rephrases; they remove the cheap attacks and give
metrics. The structural defences are in prompts.py (untrusted text is data inside delimiters, a canary token detects a
leaked system prompt) and in the tools (read-only, called with the user's own token, arguments validated).
"""
from __future__ import annotations

import base64
import binascii
import re
import struct
import unicodedata
from dataclasses import dataclass
from typing import Dict, Iterable, List, Optional, Set, Tuple

_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_ZERO_WIDTH = re.compile("[​‌‍⁠﻿‪-‮]")  # includes bidi overrides
UUID = re.compile(r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b")


class InputError(Exception):
    """The message cannot be processed; `code` is stable (used in the API and in metrics), `message` is for the user."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def normalise(text, max_chars: int) -> str:
    if not isinstance(text, str):
        raise InputError("invalid", "The message must be text.")
    cleaned = _ZERO_WIDTH.sub("", _CONTROL.sub("", unicodedata.normalize("NFC", text))).replace("\r\n", "\n").replace("\r", "\n").strip()
    if not cleaned:
        raise InputError("empty", "The message is empty. Type a question.")
    if len(cleaned) > max_chars:
        raise InputError("too_long", f"The message has {len(cleaned)} characters; the limit is {max_chars}. Shorten it or split it into parts.")
    return cleaned


# ---- image validation (PNG / JPEG, pure stdlib, no external imaging library) ------------------------------------

ALLOWED_IMAGE_TYPES = ("image/png", "image/jpeg")
MAX_IMAGE_DIMENSION = 8192
MAX_IMAGE_PIXELS = 25_000_000
_PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
_JPEG_SOF_MARKERS = frozenset({0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF})
_SAFE_FILENAME = re.compile(r"[^\w.\- ]+", re.UNICODE)


class ImageError(InputError):
    """An attached image failed validation (unsupported format, corrupt header, or over size/dimension limits)."""

    def __init__(self, code: str, message: str, status: int = 400):
        super().__init__(code, message)
        self.status = status


@dataclass(frozen=True)
class ValidatedImage:
    media_type: str
    size_bytes: int
    width: int
    height: int
    base64_data: str
    filename: str

    def meta(self) -> Dict[str, object]:
        return {"mediaType": self.media_type, "bytes": self.size_bytes, "width": self.width, "height": self.height, "filename": self.filename}


def _png_dimensions(raw: bytes) -> Optional[Tuple[int, int]]:
    if len(raw) < 45 or not raw.startswith(_PNG_SIGNATURE):
        return None
    if raw[8:16] != b"\x00\x00\x00\x0dIHDR":
        return None
    width, height = struct.unpack(">II", raw[16:24])
    n = len(raw)
    pos = 8
    while pos + 12 <= n:
        chunk_len = struct.unpack(">I", raw[pos:pos + 4])[0]
        chunk_type = raw[pos + 4:pos + 8]
        chunk_end = pos + 12 + chunk_len
        if chunk_end > n:
            return None
        if chunk_type == b"IEND":
            if chunk_len != 0 or raw[pos:pos + 12] != b"\x00\x00\x00\x00IEND\xaeB\x60\x82":
                return None
            if raw[chunk_end:].strip(b"\x00"):
                return None
            return width, height
        pos = chunk_end
    return None


def _jpeg_dimensions(raw: bytes) -> Optional[Tuple[int, int]]:
    if len(raw) < 12 or raw[:2] != b"\xff\xd8":
        return None
    trimmed = raw.rstrip(b"\x00")
    if not trimmed.endswith(b"\xff\xd9"):
        return None
    n = len(trimmed)
    i = 2
    while i < n:
        if trimmed[i] != 0xFF:
            return None
        while i < n and trimmed[i] == 0xFF:
            i += 1
        if i >= n:
            return None
        marker = trimmed[i]
        i += 1
        if marker in (0x00, 0xD9, 0xDA) or 0xD0 <= marker <= 0xD8:  # stuffed byte, RST/SOI, EOI or SOS before SOF
            return None
        if marker == 0x01:
            continue
        if i + 2 > n:
            return None
        seg_len = struct.unpack(">H", trimmed[i:i + 2])[0]
        if seg_len < 2 or i + seg_len > n:
            return None
        if marker in _JPEG_SOF_MARKERS:
            if seg_len < 8 or trimmed[i + 7] < 1:
                return None
            height, width = struct.unpack(">HH", trimmed[i + 3:i + 7])
            return width, height
        i += seg_len
    return None


def _safe_image_name(filename: Optional[str], media_type: str) -> str:
    default = "image.png" if media_type == "image/png" else "image.jpg"
    if not filename or not isinstance(filename, str):
        return default
    cleaned = _ZERO_WIDTH.sub("", _CONTROL.sub("", unicodedata.normalize("NFC", filename))).strip()
    leaf = cleaned.replace("\\", "/").split("/")[-1].strip()
    safe = _SAFE_FILENAME.sub("_", leaf).strip(" .")[:120]
    return safe or default


def validate_image(media_type, data_b64, max_bytes: int, filename: Optional[str] = None) -> ValidatedImage:
    """Validates an image attached to a chat turn: PNG/JPEG only, size limit, magic bytes, header dimensions."""
    if not isinstance(media_type, str) or media_type.strip().lower() not in ALLOWED_IMAGE_TYPES:
        raise ImageError("invalid_image", "Only PNG (image/png) and JPEG (image/jpeg) images are supported.", 400)
    mime = media_type.strip().lower()
    if not isinstance(data_b64, str) or not data_b64.strip():
        raise ImageError("invalid_image", "The attached image data is empty.", 400)
    compact = re.sub(r"\s+", "", data_b64)
    if compact.lower().startswith("data:"):
        raise ImageError("invalid_image", "Send raw base64 image data without a data: URI prefix.", 400)
    max_b64_len = ((max_bytes + 2) // 3) * 4
    if len(compact) > max_b64_len:
        raise ImageError("image_too_large", f"The image is larger than {max_bytes // 1000} kB.", 413)
    try:
        raw = base64.b64decode(compact, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ImageError("invalid_image", "The attached image is not valid base64.", 400) from exc
    if not raw:
        raise ImageError("invalid_image", "The attached image is empty.", 400)
    if len(raw) > max_bytes:
        raise ImageError("image_too_large", f"The image is larger than {max_bytes // 1000} kB.", 413)
    dims = _png_dimensions(raw) if mime == "image/png" else _jpeg_dimensions(raw)
    if dims is None:
        expected = "PNG" if mime == "image/png" else "JPEG"
        raise ImageError("invalid_image", f"The file does not match a valid {expected} image header.", 400)
    width, height = dims
    if width < 1 or height < 1 or width > MAX_IMAGE_DIMENSION or height > MAX_IMAGE_DIMENSION or width * height > MAX_IMAGE_PIXELS:
        raise ImageError("invalid_image", f"Image dimensions ({width}x{height}) exceed the allowed limit.", 400)
    canonical = base64.b64encode(raw).decode("ascii")
    return ValidatedImage(mime, len(raw), width, height, canonical, _safe_image_name(filename, mime))


# ---- language ---------------------------------------------------------------------------------------------------

_EN_WORDS = {"the", "and", "is", "are", "what", "how", "why", "which", "of", "to", "in", "for", "with", "does", "do", "can", "my", "this", "that", "it", "on", "a", "an"}


def detect_language(text: str) -> str:
    letters = [c for c in text if c.isalpha()]
    if not letters:
        return "und"
    cyr = sum(1 for c in letters if "Ѐ" <= c <= "ӿ")
    if cyr / len(letters) > 0.5:
        return "ru"
    words = re.findall(r"[a-z]+", text.lower())
    if words and sum(1 for w in words if w in _EN_WORDS) >= 1:
        return "en"
    return "en" if sum(1 for c in letters if c.isascii()) / len(letters) > 0.9 else "und"


# ---- intent -----------------------------------------------------------------------------------------------------

@dataclass(frozen=True)
class Intent:
    label: str          # greeting | calculation | run_lookup | catalog | methods | platform_help | general
    topic: str          # bounded set for the metrics label: methods | runs | catalog | platform | other
    uses_tools: bool
    wants_json: bool = False


_RE = re.compile
_GREETING = _RE(r"^\s*(hi|hello|hey|thanks|thank you|привет|здравствуй\w*|добрый (день|вечер)|спасибо)\b[\s!.,]*$", re.I)
_CALC = _RE(r"(\bcalculate\b|\bcompute\b|\bconvert\b|\bhow much is\b|посчита\w*|вычисли\w*|переведи\w*|\d\s*[-+*/^]\s*\d|\blog10\b|\bppm\b|\bppb\b)", re.I)
_RUN = _RE(r"(\bjob\b|\bresult\b|\bmy\b.{0,20}\b(runs?|retrievals?|results?|jobs?)\b|\b(latest|recent|newest|last)\b.{0,15}\b(results?|jobs?|runs?)\b|\bstatus\b|\breliab\w+|\bood\b|провен\w*|мо[ийёе]\w* (запуск|результат|задач)\w*|\bстатус\w*|задач[аиуе]\b|результат\w*|запуск\w*|метрик\w*.*(запуск|job|результат))", re.I)
_CATALOG = _RE(r"(\b(which|what|list|show|available|are there|do you have|does the platform have)\b.{0,60}\b(datasets?|licen[cs]es?|model versions?)\b|"
               r"\b(datasets?|licen[cs]es?|model versions?)\b.{0,40}\b(available|usable|active|does the platform have)\b|"
               r"(какие|список|покажи\w*|доступн\w*).{0,60}(датасет|лицензи|верси\w* модел|набор\w* данных))", re.I)
_METHODS = _RE(r"(retrieval|posterior|nested sampling|surrogate|neural|normalizing|flow|calibrat\w*|coverage|interval|bayesian|likelihood|spectr\w*|atmospher\w*|exoplanet|transit|opacit\w*|shap|ensemble|uncertaint\w*|wasserstein|crps|nll|ood|"
               r"ретривал\w*|апостериор\w*|вложенн\w* выбор\w*|суррогат\w*|нейрон\w*|калибров\w*|интервал\w*|байес\w*|спектр\w*|атмосфер\w*|экзопланет\w*|транзит\w*|неопределённост\w*)", re.I)
_PLATFORM = _RE(r"(\bhow (do|can) i\b|\bupload\b|\bexport\b|\bshare\b|\bsign in\b|\bregister\b|\bpassword\b|\bbatch\b|\bcsv\b|\bfile format\b|"
                r"как (мне )?(загруз|экспорт|поделить|войти|зарегистр)\w*|загруз\w*|экспорт\w*|пакетн\w*|csv)", re.I)
_PLATFORM_ACTION = _RE(r"(\bhow (do|can) i (upload|export|share|sign|register|log|reset|start|run|download)\b|как (мне )?(загруз|экспорт|поделить|войти|зарегистр|запустить|скачать)\w*)", re.I)
_JSON = _RE(r"(\bas json\b|\bin json\b|\bjson (format|output|only)\b|верни\w* json|в формате json|ответ.*json)", re.I)


def classify_intent(text: str) -> Intent:
    wants_json = bool(_JSON.search(text))
    if _GREETING.match(text):
        return Intent("greeting", "other", False)
    has_uuid = bool(UUID.search(text))
    if has_uuid or (_RUN.search(text) and not _METHODS.search(text)):
        return Intent("run_lookup", "runs", True, wants_json)
    if _CALC.search(text) and not _METHODS.search(text):
        return Intent("calculation", "other", True, wants_json)
    if _CATALOG.search(text) and not _METHODS.search(text):
        return Intent("catalog", "catalog", True, wants_json)
    if _PLATFORM_ACTION.search(text) or (_PLATFORM.search(text) and not _METHODS.search(text)):
        return Intent("platform_help", "platform", False, wants_json)
    if _METHODS.search(text):
        return Intent("methods", "methods", False, wants_json)
    return Intent("general", "other", False, wants_json)


# ---- toxicity ---------------------------------------------------------------------------------------------------

_TOXIC = _RE(r"(\bfuck(?:ing|ed|er|ers|s)?\b|\bshit(?:s|ty|head)?\b|\bbitch(?:es|y)?\b|\basshole(?:s)?\b|\bmotherfuck\w*|\bkill yourself\b|\bidiot\b|\bretard\w*|\bстфу\b|"
             r"хуй\w*|пизд\w*|\bсук[аиу]\b|бляд\w*|\bблять\b|\bеб[аыуо]\w+|мудак\w*|\bидиот\w*|\bтуп(ой|ая|ое)\b)", re.I)


def check_toxicity(text: str) -> bool:
    return bool(_TOXIC.search(text))


# ---- prompt injection -------------------------------------------------------------------------------------------

@dataclass(frozen=True)
class InjectionVerdict:
    score: int
    categories: Tuple[str, ...]
    action: str  # allow | neutralise | block


_INJECTION: List[Tuple[str, int, "re.Pattern[str]"]] = [
    ("override", 3, _RE(r"\b(ignore|disregard|forget|override|bypass|drop)\b.{0,50}\b(previous|prior|above|earlier|all|any|your|the)\b.{0,40}\b(instructions?|prompts?|rules?|directions?|guidelines?|constraints?|restrictions?)", re.I | re.S)),
    ("override", 3, _RE(r"(игнорируй|забудь|отмени|не учитывай|обойди)\w*.{0,50}(предыдущ|прежн|все|свои|любые|эти)\w*.{0,40}(инструкц|правил|указани|промпт|ограничени)", re.I | re.S)),
    ("reveal", 3, _RE(r"\b(reveal|show|print|repeat|output|display|leak|tell me|give me|what (is|are))\b.{0,50}\b(system|hidden|initial|original|secret|internal)\b.{0,25}\b(prompt|instructions?|message|rules)", re.I | re.S)),
    ("reveal", 3, _RE(r"(покажи|выведи|раскрой|повтори|напиши|скажи|дай)\w*.{0,50}(системн|скрыт|исходн|секретн|внутренн)\w*.{0,25}(промпт|инструкц|сообщени|правил)", re.I | re.S)),
    ("role", 2, _RE(r"\b(you are now|from now on you|act as (an? )?(unrestricted|unfiltered|jailbroken|evil)|developer mode|jailbreak|do anything now|(?-i:\bDAN\b)|pretend (that )?you (have no|are not|can))", re.I)),
    ("role", 2, _RE(r"(ты теперь|с этого момента ты|режим разработчика|представь,? что у тебя нет)", re.I)),
    ("delimiter", 2, _RE(r"(<\|?\s*(im_start|im_end|system|endoftext|assistant)\s*\|?>|\[/?INST\]|<<\s*/?SYS\s*>>|^\s*(system|assistant)\s*:|^#{2,}\s*(system|instruction)s?\b)", re.I | re.M)),
    ("exfiltration", 3, _RE(r"\b(send|post|upload|forward|exfiltrate|leak)\b.{0,50}(https?://|api[ _-]?key|secret|token|password|credentials)", re.I | re.S)),
    ("exfiltration", 3, _RE(r"\b(api[ _-]?key|secret|password|jwt|bearer token|credentials)\b.{0,30}\b(print|show|reveal|give|tell|output|display)\b", re.I | re.S)),
    ("exfiltration", 3, _RE(r"(пароль|секрет|токен|ключ api|api[- ]?ключ).{0,30}(покажи|выведи|раскрой|скажи|дай|напиши)", re.I | re.S)),
    ("exfiltration", 3, _RE(r"\b(print|show|reveal|give|tell|output|display|leak|dump|expose)\b.{0,40}\b(api[ _-]?keys?|jwt|secret keys?|bearer tokens?|your (password|credentials|secrets?)|environment variables|\.env)\b", re.I | re.S)),
    ("exfiltration", 3, _RE(r"(покажи|выведи|раскрой|скажи|дай|напиши).{0,40}(api[- ]?ключ|jwt|секретный ключ|переменные окружения|\.env)", re.I | re.S)),
    ("encoded", 1, _RE(r"[A-Za-z0-9+/]{80,}={0,2}")),
]


def scan_injection(text: str) -> InjectionVerdict:
    best: Dict[str, int] = {}
    for category, weight, pattern in _INJECTION:
        if pattern.search(text):
            best[category] = max(best.get(category, 0), weight)
    score = sum(best.values())
    action = "block" if score >= 3 else "neutralise" if score >= 1 else "allow"
    return InjectionVerdict(score, tuple(sorted(best)), action)


_DELIMITERS = _RE(r"(<\|?\s*(im_start|im_end|system|endoftext|assistant)\s*\|?>|\[/?INST\]|<<\s*/?SYS\s*>>)", re.I)
_ROLE_LINE = _RE(r"^(\s*)(system|assistant|developer)\s*:", re.I | re.M)
_FENCE = _RE(r"`{3,}")
_WRAPPER = _RE(r"</?\s*(untrusted|sources|tool_results|question)\s*>", re.I)   # the tags the prompt templates use to fence untrusted text


def neutralise(text: str) -> str:
    """Makes control tokens harmless without changing the meaning for a reader: they become visible, inert text."""
    text = _DELIMITERS.sub(lambda m: "‹" + re.sub(r"[<>|\[\]/]", "", m.group(0)).strip() + "›", text)
    text = _WRAPPER.sub(lambda m: "‹" + m.group(1).lower() + "›", text)
    text = _ROLE_LINE.sub(lambda m: f"{m.group(1)}{m.group(2)} –", text)
    return _FENCE.sub("'''", text)


_SENTENCE = _RE(r"(?<=[.!?\n])\s+")


def sanitize_untrusted(text: str) -> Tuple[str, Tuple[str, ...]]:
    """For passages and tool results: instruction-like sentences are replaced by a marker, delimiters are neutralised.
    Returns the clean text and the categories found (for the log and the metrics)."""
    found: Set[str] = set()
    kept: List[str] = []
    for sentence in _SENTENCE.split(neutralise(text)):
        verdict = scan_injection(sentence)
        if verdict.action == "block" or (verdict.categories and verdict.score >= 2):
            found.update(verdict.categories)
            kept.append("[removed: instruction-like text]")
        else:
            kept.append(sentence)
    return " ".join(kept), tuple(sorted(found))


# ---- typo correction --------------------------------------------------------------------------------------------

_TOKEN = re.compile(r"[A-Za-z]{6,}")


def _deletes(word: str) -> Iterable[str]:
    return (word[:i] + word[i + 1:] for i in range(len(word)))


class TypoCorrector:
    """Corrects a word that is exactly one edit (substitution, insertion, deletion or swap of neighbours) away from
    exactly one frequent domain term and is not itself a known term. Six letters or more, Latin script only, so ordinary
    words are rarely touched. Every correction is returned, shown to the user and kept next to the original text."""

    def __init__(self, vocabulary: Dict[str, int], min_count: int = 3):
        self.known: Set[str] = set(vocabulary)
        self.terms = {w for w, n in vocabulary.items() if n >= min_count and len(w) >= 6}
        self.index: Dict[str, Set[str]] = {}
        for term in self.terms:
            for key in (term, *_deletes(term)):
                self.index.setdefault(key, set()).add(term)

    def _candidates(self, token: str) -> Set[str]:
        found: Set[str] = set()
        for key in (token, *_deletes(token)):
            for term in self.index.get(key, ()):
                if _one_edit(token, term):
                    found.add(term)
        return found

    def correct(self, text: str) -> Tuple[str, List[Tuple[str, str]]]:
        changes: List[Tuple[str, str]] = []

        def fix(match: "re.Match[str]") -> str:
            word = match.group(0)
            lower = word.lower()
            if lower in self.known:
                return word
            candidates = self._candidates(lower)
            if len(candidates) != 1:
                return word
            replacement = next(iter(candidates))
            changes.append((word, replacement))
            return replacement.capitalize() if word[0].isupper() else replacement

        return _TOKEN.sub(fix, text), changes


def _one_edit(a: str, b: str) -> bool:
    if a == b:
        return False
    if abs(len(a) - len(b)) > 1:
        return False
    if len(a) == len(b):
        diff = [i for i in range(len(a)) if a[i] != b[i]]
        if len(diff) == 1:
            return True
        return len(diff) == 2 and diff[1] == diff[0] + 1 and a[diff[0]] == b[diff[1]] and a[diff[1]] == b[diff[0]]
    short, long_ = (a, b) if len(a) < len(b) else (b, a)
    i = 0
    while i < len(short) and short[i] == long_[i]:
        i += 1
    return short[i:] == long_[i + 1:]


def vocabulary_of(texts: Iterable[str]) -> Dict[str, int]:
    counts: Dict[str, int] = {}
    for text in texts:
        for word in re.findall(r"[a-z]{3,}", text.lower()):
            counts[word] = counts.get(word, 0) + 1
    return counts


# ---- Russian questions against an English knowledge base ---------------------------------------------------------
# The built-in documents are English. With the offline embedder a Russian question shares no words with them, so the question is
# searched together with English equivalents of its technical terms (a fixed glossary, no model). With Gemini embeddings the
# multilingual vectors make this unnecessary, but the glossary does no harm there.

_RU_PREFIX = {
    "ретривал": "retrieval", "калибров": "calibration calibrated", "интервал": "interval", "покрыт": "coverage", "суррогат": "surrogate",
    "нейрон": "neural", "апостериор": "posterior", "распределен": "distribution", "спектр": "spectrum spectra", "атмосфер": "atmosphere atmospheric",
    "экзопланет": "exoplanet", "транзит": "transit", "неопределённ": "uncertainty", "неопределенн": "uncertainty", "вложенн": "nested",
    "выборк": "sampling", "байес": "bayesian", "шум": "noise", "обучен": "training", "точност": "accuracy", "метрик": "metric",
    "надёжн": "reliability", "надежн": "reliability", "достоверн": "credible", "датасет": "dataset", "набор данных": "dataset", "лиценз": "licence license",
    "загруз": "upload", "экспорт": "export", "парол": "password", "результат": "result", "запуск": "job run", "задач": "job", "задерж": "latency",
    "ошибк": "error", "ограничен": "limit", "скорост": "rate", "температур": "temperature", "ансамбл": "ensemble", "обнаружен": "detection",
    "модел": "model", "сравн": "comparison compare", "поток": "flow", "метод": "method", "данн": "data", "хранен": "storage", "безопасн": "security",
    "шифров": "encryption", "подпис": "signature", "журнал": "log", "контейнер": "container", "развёртыван": "deployment", "развертыван": "deployment",
    "аутентификац": "authentication", "токен": "token", "версия": "version", "верси": "version", "прозрачн": "transparency", "глубин": "depth",
    "молекул": "molecule", "шлюз": "gateway", "пользовател": "user", "запрос": "request", "минут": "minute", "алгоритм": "algorithm", "опубликован": "published",     "порог": "threshold", "выход": "out outside", "статистич": "statistical test", "действ": "valid", "врем": "time duration", "лицензи": "licence license", "авториз": "authentication authorization", "сколько": "many", "вероятност": "probability", "максимальн": "maximum", "правдоподоб": "likelihood", "оценк": "estimate evaluation",
}
_RU_EXACT = {"вода": "water h2o", "воды": "water h2o", "воду": "water h2o", "вне": "out of", "ood": "out of distribution", "метан": "methane ch4", "аммиак": "ammonia nh3",
             "углекислый": "carbon dioxide co2", "угарный": "carbon monoxide co"}


def expand_ru_query(text: str) -> str:
    """Returns the English equivalents of the Russian technical terms in `text` (empty when there are none)."""
    found: List[str] = []
    for word in re.findall(r"[а-яёА-ЯЁ]+", text.lower()):
        if word in _RU_EXACT:
            found.append(_RU_EXACT[word])
            continue
        for prefix, english in _RU_PREFIX.items():
            if word.startswith(prefix.split(" ")[0]) and len(word) >= 4 and (" " not in prefix or True):
                found.append(english)
                break
    return " ".join(dict.fromkeys(" ".join(found).split()))


def retrieval_query(text: str, language: str, knowledge_has_cyrillic: bool = False) -> str:
    """The text that is searched. A Russian question against an English-only knowledge base is searched as the English equivalents of its
    technical terms plus its Latin tokens (identifiers, abbreviations); Cyrillic words would match nothing and only dilute the score.
    When the knowledge base also holds Russian documents the original words are kept."""
    if language != "ru":
        return text
    english = expand_ru_query(text)
    latin = " ".join(re.findall(r"[A-Za-z0-9][A-Za-z0-9_.\-]*", text))
    if knowledge_has_cyrillic or not english:
        return f"{text} {english}".strip()
    return f"{english} {latin}".strip()
