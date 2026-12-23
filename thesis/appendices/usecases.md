# Use case scenarios {.appendix #app:usecases}

@@tbl:uc1 and @@tbl:uc2 describe the two key scenarios.

:::table tbl:uc1 UC-1: Retrieve parameters for a spectrum (US-2.1, US-4.2, US-5.1)

| Element | Description |
|:----------------|:----------------------------------------------------------------------------------|
| Actor | Retrieval scientist |
| Precondition | The user is signed in with the role *researcher*; at least one model version has passed its calibration report |
| Main flow | 1. The user opens "New retrieval" and uploads a spectrum file with wavelength, depth and uncertainty. 2. The system checks the file against the wavelength grid. 3. The system runs the surrogate and computes the reliability flag. 4. The system stores the result with its provenance record. 5. The system shows the parameters with 68% and 95% intervals, the plots and the flag |
| Alternative A1 | Step 2, the file is invalid: the system shows the error and the expected format; nothing is stored |
| Alternative A2 | Step 3, the input is out of distribution: the result is stored and shown with the flag, the reason and the advice to run nested sampling |
| Postcondition | The result is in the registry with a unique identifier and complete provenance |

:::

:::table tbl:uc2 UC-2: Prepare retrieved parameters for a paper (US-1.3, US-5.2, US-5.4, US-6.1)

| Element | Description |
|:----------------|:----------------------------------------------------------------------------------|
| Actor | Archive data curator |
| Precondition | Shared results exist; the user is signed in with the role *curator* |
| Main flow | 1. The curator searches the registry by target, model version and reliability flag. 2. The system lists the matching results. 3. The curator selects results and requests an export. 4. The system checks the licence and terms of every source dataset. 5. The system creates a CSV file with values and intervals and a JSON file with provenance |
| Alternative A1 | Step 4, some results are based on data that must not be redistributed: their export is refused and the terms are shown; the remaining results are exported |
| Alternative A2 | Step 3, the selection contains results marked "out of distribution": the system warns the curator, and the flag stays in every exported row |
| Postcondition | The files can accompany a paper, from which an archive can take the values; every row carries its identifier and flag |

:::

@@fig:sequence shows UC-1 at the level of requirements; section 3 describes the exchange between the services.

:::figure fig:sequence sequence-uc1.png 17cm
System sequence diagram of UC-1
:::

