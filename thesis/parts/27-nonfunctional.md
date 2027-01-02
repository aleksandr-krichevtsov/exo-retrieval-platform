## Non-functional requirements {#sec:nfr}

Eight non-functional requirements (NFR) have measurable targets (@@app:nfr). The strictest ones follow from the KPIs: a median inference time of at most 1 second per spectrum, a batch of 1,000 spectra in at most 20 minutes, a registry search in at most 2 seconds, and complete provenance for every result, with medians reproducible within 1%. The others cover security (encrypted traffic, hashed passwords, access by role), usability (at least three volunteers each complete UC-1 in at most 3 minutes without help), accessibility at level AA of the Web Content Accessibility Guidelines [@w3c2018wcag], and portability (a container without a graphics processor).

NFR-5 requires the public deployment to be available at least 99% of the time from the pre-defence to the final defence. A scheduled check that runs on GitHub, outside the platform and its cloud, measures it from 9 January 2027 on, so no result exists yet.

## Legal and ethical requirements {#sec:legal}

The scientific data contain no personal data. Personal data arise from user accounts: e-mail address, name and the log of actions. The legal basis is Article 6(1)(b) of the General Data Protection Regulation (GDPR), processing that is necessary to provide the service [@eu2016gdpr]. Account data must be deleted within 30 days of a request, and action logs are kept for 12 months. The assistant stores conversations until the user deletes them or 90 days pass without use. Questions, with the job data they need, are sent to an external language model service; the interface must say so. Volunteers of the usability test must agree in writing; their results are kept only under codes.

The ABC database is published under the licence CC BY 4.0, which permits use and export with attribution [@changeat2022zenodo] (all licences: @@app:licences). The Ariel Data Challenge data may be used only for non-commercial purposes and must not be redistributed [@kaggle2025adc]. The platform is therefore non-commercial, records the terms of every dataset and refuses restricted exports. Only public data are used, so no consent of an organisation is needed.

## Risks {#sec:risks}

@@app:risks assesses nine project risks. Four influenced the design most:

- *The surrogate misses the targets of K2.* Mitigation: an ensemble of models.
- *Results do not transfer to real observations.* Mitigation: the reliability flag.
- *One developer does not finish in time.* Mitigation: the MoSCoW cut order.
- *The archive accepts parameters only from peer-reviewed publications* [@nasa2025contribute]. Mitigation: publication-ready records, no promise of publication.

## Summary of the requirements {#sec:rsummary}

The chain from problems to goals, KPIs, epics and stories makes every backlog function traceable to a need. K1 and K4 are verified by a batch of 1,000 spectra on the deployed platform, K2 and K3 on spectra not used for training, the Must stories by acceptance tests, and the NFR by benchmarks and checks. Section 4 states which requirements were met.
