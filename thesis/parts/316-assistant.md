## AI assistant {#sec:adr-assistant}

**Context.** A result raises two questions: what does this number mean, and what happened in my run? The answers are spread over documents and logs, and a general chatbot might invent them.

**Decision.** A separate service answers from evidence only: {{kb_docs}} documents, seven of them open-access articles, and, through read-only tools, the user's own jobs and results. If no passage is relevant enough and no tool returns data, it declines without asking a language model. Otherwise a Gemini model of Google writes the answer; a second model steps in if the first fails. The service then removes invented citations and marks numbers that are not in the evidence. A picture of a plot can be attached; it is not stored.

**Alternatives.** A direct call from the page to the model would expose the key and allow no checks. Ready frameworks hide steps that must be tested.

**Requirements** (@@app:adr-assistant)**.** Seven prompt templates, six tools, protection against manipulated input; {{asst_tests}} tests. In the live run of 25 December, all 15 checks of the dialogues were met. *Limitation:* answers should take less than 10 seconds, but 8 of the 12 written by a model took longer. With 12 users at once on a free account, 95% of the answers came within 13 seconds, and a third were given without the model.
