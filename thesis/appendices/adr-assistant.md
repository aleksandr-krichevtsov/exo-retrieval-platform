# AI assistant: decision record and checklist {.appendix #app:adr-assistant}

**Status.** Accepted. First version on 15 December 2026, in the cloud since 19 December, corrected after live tests on 25 and 29 December, input of pictures since 30 December 2026, formulas since 2 January 2027.

**Context.** A researcher or curator who looks at a result has two kinds of questions. What does this number mean, and how was it obtained? What happened in my run? The answers exist, but they are spread over the model card, the description of the data and the logs. A general chatbot would answer from memory and could invent a value. In science, a wrong explanation beside a correct number is as harmful as a wrong number. The assistant is therefore an interpreter of results and not a general conversation partner: what it does not find, it says it does not find.

**Decision.** The assistant is a service of its own between the web page and the language model (@@fig:assistant). The page never talks to the model, and the model never talks to the platform.

:::figure fig:assistant assistant-pipeline.png 17cm
Path of one question through the assistant
:::

- *Before the model.* The service limits length and number of questions, removes hidden characters, looks for attempts to change its instructions and corrects typing errors in English. A Russian question is extended by the English technical terms of the documents.
- *Evidence.* The knowledge base has {{kb_docs}} documents (about {{kb_pages}} pages): documents and evidence files of the project and seven open-access articles. A question is searched by words (BM25) and by similarity; the two lists are merged. Passages below a relevance of 0.45 are dropped. With this limit, {{kb_offtopic}} of 20 questions outside the subject are rejected.
- *Tools.* A small model proposes which of six tools to use; the service checks the proposal and calls the tool with the access token of the user. Foreign jobs therefore stay invisible. The tools only read.
- *Models.* There are three levels, for planning, for answers and for difficult questions (the last two use the same model at present), and a fallback. A model that fails three times in a row is not called for 60 seconds. If no model answers, the service shows the passages and says that no language model was used.
- *After the model.* Citations that do not exist are removed. Numbers that do not occur in the evidence are marked. A secret mark in the instructions reveals an answer that repeats them. The page draws formulas with the library KaTeX, whose commands for links, pictures and HTML are switched off.
- *Pictures.* A PNG or JPEG of at most 2 MB, such as a plot, can be added to a question. It is sent with this question only and not stored. Speech is not supported.

**Data protection.** The question, an attached picture and the job data needed for the answer are sent to Google; the page says so. The log contains only the length and a hash of a question. A user can delete all conversations. When the account is deleted on the web page, they are deleted too; if the assistant does not answer at that moment, they disappear like all unused ones after 90 days.

@@tbl:as-alt, @@tbl:as-res, @@tbl:as-lim and @@tbl:as-check contain the alternatives, the measurements, the limitations and the requirements.

:::table tbl:as-alt Alternatives for the assistant

| Alternative | Advantage | Disadvantage | Why not chosen |
|:------------------|:-------------------|:-----------------------|:-----------------------|
| Direct call from the page to the model | Little code | Key visible; no search, no checks | It would be a simple copy of a chatbot |
| Framework such as LangChain | Ready parts | Steps are hidden and harder to test | Every step must be testable and explainable |
| Function calls of the model interface | Less own code | Bound to one provider; could not be checked when it was designed | A proposal as JSON works with any model |
| Vectors of Gemini for the search | Probably better hits | Needs a key and a network for every test; the measurement stopped at the quota | Own vectors without a network; the weakness is measured |
| Answer from general knowledge if nothing is found | Always an answer | Main source of invented facts | The assistant declines |
| Telegram as a second interface | Familiar | A second access to protect and test | The web page is enough |

:::

:::table tbl:as-res Measurements of the assistant

| Test | Condition | Result |
|:-------------------------------|:-------------------------------|:-------------------------------|
| Search | 60 questions with a known passage | In {{kb_recall}} of them a right passage is among the first five; with the search by words alone in {{kb_recall_word}} |
| Questions outside the subject | 20 questions | {{kb_offtopic}} rejected without a model |
| Dialogues with the real model | 14 dialogues with 15 questions, 25 December | All 15 checks of the process met; 12 answers by a model in 6.0 to 30.3 seconds, 8 above 10 seconds |
| The same, first run | 15 December | 12 of 15 met; two answers contained factual errors |
| Pictures | A plot and a screenshot, 30 December | Both checks met, in 10.3 and 5.9 seconds |
| Load | 12 users at once, 36 questions, 15 December | All answered, 12 of them without a language model; half within 2.8 seconds, 95% within 13.0 seconds (limit 10) |

:::

The checks of a dialogue test the process: the right tool, a source, no secret. They do not grade the content. The answers of 25 December were therefore also read against the documents; no factual error was found.

**Consequences.** *Positive:* every answer can be checked, and the platform works without the assistant. *Negative:* answers depend on a foreign service whose models and limits change; the main model is a preview version. *Neutral:* the knowledge base must be built again when a document changes; the pipeline checks this.

:::table tbl:as-lim Known limitations of the assistant

| Limitation | Effect | Possible solution |
|:-----------------------------|:-----------------------------|:-----------------------------|
| Answers can take longer than 10 seconds | The requirement is not met under load and for many single questions | Paid access or a model on an own server |
| The search by similarity is weak; together with the words it is not better than the words alone | A passage can be missed | Finish the measurement with the vectors of Gemini |
| The checks do not notice a wrong conclusion from right evidence | In the first run a comparison of two numbers was reversed | Evaluation of answers by experts |
| Tools were tested with a substitute of the platform | A difference to the real platform can stay unnoticed | Automatic test with the complete system |
| Conversations are lost at a restart in the cloud | The user starts again | Permanent storage |
| The author wrote the test questions and chose the limit on them | The rejection rate may be lower for other questions | Questions by other people |

:::

{{paths}} The detailed documentation is in docs/ai-assistant/README.md.

:::table tbl:as-check Requirements of the criterion AI Assistant

| Requirement | Status | Where | How to check |
|:-----------------------|:-------|:----------------------------|:----------------------------|
| Minimum: purpose, diagram, limits, guide for users | Met | @@fig:assistant; docs/ai-assistant/README.md; @@app:guide | Read |
| System prompt and at least three templates, explained | Met | docs/ai-assistant/prompts.md: eight parts, seven templates | services/assistant/scripts/write_prompt_docs.py \-\-check |
| Page, service and model in separate layers | Met | web/src/pages/assistant.tsx; services/assistant | Read |
| Status, stop, new conversation | Met | web/src/features/assistant | web/e2e/assistant.spec.ts |
| Input checked; errors and limits of the model handled | Met | preprocess.py, llm.py in services/assistant | {{asst_tests}} tests, {{asst_cov}} of the code |
| Keys outside the code; protection against manipulated input; limits | Met | secret_env.py, preprocess.py; 20 questions per minute and user | Tests test_prompt_injection, test_per_user_rate_limit |
| At least ten example dialogues | Met | docs/ai-assistant/evidence/dialogs-gemini.md | services/assistant/scripts/dialogs.py |
| Answer in less than 10 seconds | Not met | @@tbl:as-res | evidence/loadtest-gemini.md |
| Ten users at once | Partly | 12 users answered, a third without a model | The same file |
| Cyrillic; history of the conversation | Met | Dialogues D02 and D09 | dialogs-gemini.md |
| Maximum: several models, fallback | Met | llm.py | Dialogue D05 |
| Knowledge base of 100 pages, vector search, upload, metrics | Met | services/assistant/retrieval.py, corpus | evidence/retrieval-eval-local.md |
| At least three tools | Met | tools.py: six | Dialogues D04 to D08 |
| Processing before and after; sources | Met | preprocess.py, orchestrator.py | tests in services/assistant/tests |
| Context and personal settings | Met | Settings of style and length, saved notes | Settings on the page Assistant |
| Another type of input | Met | Documents (staff) and pictures; no speech | evidence/dialog-image-gemini.md |
| Metrics, logs, alerts, cost | Partly | metrics.py; six alert rules; cost counter without prices | Dashboard and rules were not tried in operation |
| Cache, streaming, description of the interface | Met | orchestrator.py; /api/assistant/openapi.json | infra/scripts/smoke-test.sh |
| Deployed | Met | Azure; one dialogue of 2 January in @@fig:g-assistant | Ask a question at the public address |

:::
