# Generation diagnosis (scripts/diagnose_generation.py)

Run at 2026-12-15 10:51 (UTC) against the live API with the student's key (the key is not recorded), model `gemini-3-flash-preview`. One question, the same text each time; `[END]` is the marker the answer was asked to finish with, so `answer reached the marker = no` means the text stops early.

| Variant | Output limit | Thinking level | Finish reason | Prompt tokens | Answer tokens | Thinking tokens | Characters | Reached the marker |
|---|---|---|---|---|---|---|---|---|
| as the service sends it (short answers) | 320 | model default | MAX_TOKENS | 48 | 11 | 305 | 61 | no |
| as the service sends it (medium answers) | 640 | model default | - | - | - | - | - | - |
| ↳ the API answered | | | | | | | | LlmRateLimited: RESOURCE_EXHAUSTED: You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.g |
| a larger output limit | 2048 | model default | STOP | 48 | 88 | 487 | 518 | yes |
| thinking level low, limit 320 | 320 | low | - | - | - | - | - | - |
| ↳ the API answered | | | | | | | | LlmRateLimited: RESOURCE_EXHAUSTED: You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.g |
| thinking level minimal, limit 320 | 320 | minimal | - | - | - | - | - | - |
| ↳ the API answered | | | | | | | | LlmRateLimited: RESOURCE_EXHAUSTED: You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.g |
