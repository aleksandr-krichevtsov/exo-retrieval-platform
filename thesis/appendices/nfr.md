# Non-functional requirements {.appendix #app:nfr}

@@tbl:nfr gives the measurable value of each requirement and the item it supports.

:::table tbl:nfr Non-functional requirements

| ID | Category | Requirement and measurable value | Linked to |
|:-------|:---------------|:---------------------------------------------------------------|:-------------|
| NFR-1 | Performance | Median inference time of at most 1 s per spectrum on one processor core, with 2,000 posterior samples and the reliability flag | K1, H4, US-2.1 |
| NFR-2 | Performance | A batch of 1,000 spectra is processed and stored in at most 20 min; a search over 10,000 results returns in at most 2 s | K1, US-2.2, US-5.2 |
| NFR-3 | Reproducibility | All stored results carry all mandatory provenance fields; a repeated run of 100 randomly chosen results gives the same medians within 1% | K4, US-5.1 |
| NFR-4 | Security | All traffic over HTTPS (TLS 1.2 or higher); passwords stored only as salted hashes (bcrypt or Argon2); upload, export and administration only for signed-in users with the matching role; no raw challenge data on the server | US-1.3, US-5.4 |
| NFR-5 | Availability | The public deployment is available at least 99% of the time per month, measured from outside the platform and its cloud, from the pre-defence to the final defence | Public address |
| NFR-6 | Usability | In a test with at least three volunteers who have not used the platform, each completes UC-1 in at most 3 min without help | UC-1 |
| NFR-7 | Accessibility | The key screens meet the Web Content Accessibility Guidelines 2.1 at level AA, checked by an automated tool and by a test with the keyboard only | US-2.1, US-5.2 |
| NFR-8 | Portability | The inference service runs from a container image with pinned library versions, without a graphics processor | K1 |

:::
