# RETROSPECTIVE

## Results against the requirements {#sec:results}

@@tbl:outcome compares the results with section 2; @@app:status assesses every story and requirement.

:::table tbl:outcome Results against the requirements

| Requirement | Result | Explanation |
|:-----------------|:-------------|:---------------------------------------------------|
| K1 Turnaround | Met | 4.3 minutes for 1,000 spectra on one core (limit 20) |
| K2 Agreement and calibration | Partly | Calibration met; agreement met for five gases, not for the temperature (2.89σ, limit 1) |
| K3 Unusual inputs | Met | On the author's benchmark; the part on the official test set cannot be measured |
| K4 Publication-ready share | Met | 95.5% (target 90%) |
| 11 Must stories | 10 done, 1 partly | The calibration report is not in the interface |
| 10 other stories | 3 done, 2 partly, 5 not | See below |
| NFR-1, NFR-2 Performance | Met on one core | 0.23 seconds (limit 1), but 1.0 at the normal size in the cloud, without a margin. Search over 10,000 results: at most 0.025 seconds (limit 2), on a local system |
| NFR-5 Availability | Open | Measured from 9 January 2027 |
| NFR-6 Usability | Not verified | By the rule fixed before the test: 2 valid attempts of 3. By the wording alone, all three people stayed within 3 minutes, a reading added afterwards (@@sec:adr-ux) |
| Other NFR | Met | NFR-3: 100 stored results, repeated on a local system, gave identical medians |

:::

## Unfinished work and its reasons {#sec:unfinished}

**Signal extraction (EP3).** Four of the five stories not started concern instrument data. The cut order of @@sec:scope was applied: the Must stories came first, and no time was left. The fifth is the comparison of two model versions.

**Promises of the topic application.** The platform does not start training runs; they remain scripts. The interface shows neither learning curves nor a comparison of runs.

**Details of a result.** Only summaries of the posterior are stored, so samples cannot be downloaded, and the spectrum of the model is not drawn over the input. The page with the calibration reports shows only whether a model version passed.

**Assistant.** The limit of 10 seconds is not kept on a free account.

## Technical compromises {#sec:compromises}

- *Noise against accuracy.* Training with noise makes the intervals reliable on noisy spectra, but costs agreement in temperature on clean ones.
- *Cost against reserve.* In the cloud, most applications have one copy, inference has a quarter of a core, and RabbitMQ has no permanent storage.
- *Simplicity against separation.* One identity serves all applications in the cloud.
- *Speed of tests against breadth.* Browser tests use one engine and a simulated server.

## Reviews and lessons {#sec:lessons}

The experts' reviews changed the design in three places: messages replaced most direct calls between services, users tested the interface, and containers received metrics and a vulnerability scan.

Three lessons remain. First, some errors appear only under real conditions: at least seven faults were seen only in the cloud, and no test had foreseen that a browser translates the page. Deployment and a test with users should come early. Second, rules fixed in advance protect the author from himself: without them, the results for the temperature and for NFR-6 could have been described as success. Third, a measuring instrument needs a test too: the task sheet did not ask for a reason, which made one result ambiguous.

## Summary of the retrospective {#sec:retsummary}

The Must part of the platform works and is deployed; one of its stories has a gap. The main scientific target is reached for the gases and missed for the temperature. Extraction from instrument data was not started.
