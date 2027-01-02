# User guide {.appendix #app:guide}

This guide describes the platform for its users. It needs a current browser and an internet connection; the interface adapts to computers, tablets and phones. The address is on the project page, aleksandr-krichevtsov.github.io/exo-retrieval-platform. Nothing has to be installed. The screenshots show the running application with the trained model. Tom Novak and Anna Weber are invented accounts on a local system; the picture of the assistant was taken by the author on the public platform.

**1. Account.** Choose *Create one* on the sign-in page and enter name, e-mail address and a password of at least ten characters with a letter and a digit. A new account has the role *researcher*. The operator of the platform assigns the roles *curator* and *administrator*. After an hour the sign-in ends; a window then asks for the password again, and a chosen file is kept. Public pages of results can be read without an account. To delete the account, press your name in the menu (on a phone the button with your initials), then *Delete account…*, and confirm with the password. Your name, e-mail address and password are then erased at once. Results that you shared remain without your name; spectra and private results stay stored, but nobody can open them. Another device that is signed in keeps access for up to an hour. This cannot be undone.

**2. First page.** A researcher starts at *My results* (@@fig:g-start), a curator at *Registry*. The menu stands on the left, on a phone at the bottom.

:::figure fig:g-start guide-start-page.jpg 15cm
First page of a researcher before the first retrieval
:::

**3. Retrieve the parameters of one spectrum.**

1. Press *Upload a spectrum*. The page *New retrieval* opens (@@fig:g-new).
2. Choose a CSV file. It needs a header row with the columns wavelength_um (centre of the bin in micrometres), depth (transit depth between 0 and 1) and depth_err (its 1σ uncertainty, above 0), and one row for each of the 52 wavelengths of the model. *Download a sample file* gives a correct example. The file is checked at once. If something is wrong, the page names the row or column, and nothing is stored.
3. Enter the *Source* (telescope and instrument, archive or simulation) and the *Reduction pipeline* (how the spectrum was made; for a simulation, the model). Both are required, because they become part of every result. The *Target*, for example the name of the planet, is optional. Do not enter names of people. If you upload the same file again, the first details are kept.
4. The *Model version* is already selected. Its mark "passed calibration report" means that the intervals and the reliability mark met their limits; the temperature did not reach the planned agreement with nested sampling.
5. Press *Run retrieval*. After about a second the result opens by itself.

:::figure fig:g-new guide-new-retrieval.jpg 15cm
Page New retrieval with the details of the spectrum and the rules for the file
:::

**4. Read the result** (@@fig:g-result)**.** The table shows for each of the six parameters the median and the intervals that contain the true value with a probability of 68% and 95%. Abundances are given as the decimal logarithm of the share of the gas: −4 means one particle in 10,000. Beside them stand the reliability and the provenance: file, target, source, reduction pipeline, model, training data and time. *Download CSV* saves the values, *Copy as JSON* the provenance.

:::figure fig:g-result guide-result-science.jpg 15cm
Result of an ordinary spectrum
:::

**5. The mark "Unusual input"** (@@fig:g-flag)**.** It means that the spectrum differs from the data with which the model was trained, for example by much stronger noise. The intervals may then be too narrow. Do not use the values before a full nested-sampling retrieval has confirmed them. The mark "In distribution" does not prove that a result is correct. For the temperature, nested sampling is advised in any case.

:::figure fig:g-flag guide-result-unusual.jpg 15cm
Result with the mark Unusual input
:::

**6. Many spectra.** Open *Batches* and *New batch*, choose up to 1,000 files, give the batch a name and enter source, pipeline and, if all files show the same planet, the target. Files with errors are listed and left out. The page shows the progress (@@fig:g-batch); each spectrum gets its own result under *My results*. Spectra that were already processed with the same model are not calculated again.

:::figure fig:g-batch guide-batch.jpg 15cm
Progress of a batch
:::

**7. Share a result.** Results are private. *Share with registry* makes a result visible to curators. This cannot be undone: a shared result can neither be changed nor deleted. A curator can export it; then it also gets a public page, without your name.

**8. Search and export (curator).** The *Registry* (@@fig:g-registry) finds shared results by identifier or checksum, target, model, reliability and range of a parameter. Tick the results and press *Export selected*. The window (@@fig:g-export) shows whether the terms of the training data allow the export. The CSV file contains the values, the JSON file also the complete provenance. Every exported row keeps its identifier and its flag. The export makes the results public: each one gets a page with a permanent address, which a paper can cite and which anyone can read. This cannot be undone.

:::figure fig:g-registry guide-registry.jpg 15cm
Registry with two selected results
:::

:::figure fig:g-export guide-export-dialog.jpg 15cm
Window for the export
:::

**9. Ask the assistant** (@@fig:g-assistant)**.** The page *Assistant* answers questions about methods and about your own jobs and results, in English or Russian. Marks such as [S1] lead to the sources below the answer. A picture (PNG or JPEG, up to 2 MB) can be added to a question. Questions, pictures and the needed job data are sent to Google; do not enter confidential information. The assistant can be wrong: check numbers that it marks. *Settings* changes the style of the answers and deletes all your conversations.

:::figure fig:g-assistant guide-assistant.jpg 15cm
Answer of the assistant with its sources
:::

**10. Live analytics** (@@fig:g-analytics)**.** The page shows the work of the whole platform without names: waiting jobs, results per minute, calculation time, failures and the share of unusual inputs in the last 1, 5 or 15 minutes. It renews itself. If the connection is lost, the page says so and tries again.

:::figure fig:g-analytics guide-analytics.jpg 15cm
Live analytics during a batch
:::

**11. Display.** *Display settings* offers a light and a dark theme and three text sizes.

@@tbl:g-faq helps with common problems.

:::table tbl:g-faq Problems and their solution

| Problem or message | Meaning | What to do |
|:-------------------------------|:-------------------------------|:-------------------------------|
| "This file has … wavelength bins" | The spectrum is on another grid | Convert it to the 52 wavelengths of the sample file |
| "The column depth_err is missing" | The uncertainties are not in the file | Add the column |
| "The retrieval could not start" | A service does not answer | Press *Retry* after a minute; the file is kept |
| "E-mail or password is not correct" | – | Try again. In the cloud, a password cannot be reset by e-mail; ask the operator |
| "Try again in … s" | Too many requests in a short time | Wait; a batch waits by itself |
| A section is missing in the menu | Your role does not include it | Ask the operator for the role |
| The assistant shows only passages | No language model is available | Read the passages or ask later |

:::

**Own installation.** The platform also runs on an own computer with Docker, 4 GB of memory and the repository. Copy the file .env.example to .env and set your own passwords; then *bash scripts/stack-up.sh \-\-build* starts all containers with invented test data and a simple test model. Section 10.3 of docs/ml/README.md describes how to load the trained model instead.
