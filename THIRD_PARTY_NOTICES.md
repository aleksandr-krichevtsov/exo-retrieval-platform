# Third-party notices

## Data

Files **derived from the Atmospheric Big Challenge (ABC) database** — Q. Changeat and K. H. Yip, RAS Techniques and
Instruments 2(1), 45–61 (2023), doi:10.1093/rasti/rzad001; data: Zenodo record 6770103, doi:10.5281/zenodo.6770103 —
licensed under **Creative Commons Attribution 4.0 International (CC BY 4.0)**,
https://creativecommons.org/licenses/by/4.0/. Changes: the spectra were cleaned and split, and the files below were
computed from them.

| Where | What |
|---|---|
| `services/inference/models/surrogate-abc-v1.npz` | Weights of the neural surrogate trained on ABC spectra and generation parameters |
| `docs/ml/examples/abc_heldout_planet_4.csv` | One ABC spectrum (held-out split), as an input example |
| `docs/ml/evidence/`, `docs/ml/figures/`, `docs/ml/data-manifest.json`, `db/seeds/01_abc_surrogate.sql` | Metrics, figures, checksums and the 52-bin wavelength grid computed from ABC |
| Azure Blob Storage, container `datasets` (not in the repository): `abc-heldout-1000/abc-heldout-1000.tar.gz` | 1,000 ABC spectra of the held-out split, re-exported as platform CSV files by `ml/scripts/export_heldout_csv.py` for the KPI K1/K4 measurement; its `manifest.json` carries this attribution |

The raw ABC files are not stored in the repository. No Ariel Data Challenge (Kaggle) data are stored or redistributed.

## Code

Third-party code that is **stored in this repository** (not only installed as a dependency):

| Where | What | Licence |
|---|---|---|
| `docs/api/reference/index.html` | The Redoc viewer 3.0.1 (`redoc.standalone.js`), embedded so that the page works offline | MIT, see below |
| `web/src/components/ui/` | Components written after the shadcn/ui pattern and code (https://ui.shadcn.com), themed with the platform tokens | MIT, see below |
| `docs/frontend/lighthouse/result-desktop.html`, `result-mobile.html` | Lighthouse 12.2.1 reports: they contain the Lighthouse report viewer, with its licence headers kept | Apache License 2.0, see below |
| `docs/frontend/bundle-report.html` | Bundle treemap made by rollup-plugin-visualizer 5.12.0: it contains its viewer | MIT, see below |

Dependencies installed by npm keep their own licences (each package's `package.json`; the versions are fixed in each
`package-lock.json`); the Python dependencies of the inference service are pinned in
`services/inference/requirements.txt`, those of the AI assistant in `services/assistant/requirements.txt` and those of the ML
pipeline bounded in `ml/requirements.txt`, each under its own licence. Those bundled into the built web
interface include React, Radix UI, TanStack Query, Zustand, React Router, react-hook-form, zod, translation-resilience, KaTeX and Tailwind CSS (MIT),
class-variance-authority (Apache License 2.0), Lucide icons (ISC) and the fonts Space Grotesk, IBM Plex Sans and IBM
Plex Mono (SIL Open Font License 1.1, through the @fontsource packages).

## Papers in the assistant's knowledge base

`services/assistant/corpus/papers.jsonl` (created by `services/assistant/scripts/ingest_papers.py` on 15 December 2026) contains the text of the following open-access articles, each published under the **Creative
Commons Attribution (CC BY)** licence. The version number of the licence is not recorded by the script; the licence text
printed in each article applies. The script searches the first pages of every downloaded PDF for the phrase "Creative
Commons Attribution License" and leaves the paper out if it is missing (all seven passed, 118 pages total; evidence in
`docs/ai-assistant/evidence/papers-ingest.md`); the page where the licence was
read is recorded in `services/assistant/papers/manifest.json`. Changes: the text was extracted from the PDF
and split into passages for retrieval; the assistant quotes passages with their title and source. The authors, titles and
journals are those of the publishers' pages.

| Article | Licence |
|---|---|
| M. Vasist, F. Rozet, O. Absil, P. Mollière, E. Nasedkin, G. Louppe (2023), Astronomy & Astrophysics 672, A147, doi:10.1051/0004-6361/202245263 | CC BY |
| T. D. Gebhard, J. Wildberger, M. Dax, A. Kofler, D. Angerhausen, S. P. Quanz, B. Schölkopf (2025), Astronomy & Astrophysics 693, A42, doi:10.1051/0004-6361/202451861 | CC BY |
| F. Ardévol Martínez, M. Min, D. Huppenkothen, I. Kamp, P. I. Palmer (2024), Astronomy & Astrophysics 681, L14, doi:10.1051/0004-6361/202348367 | CC BY |
| Q. Changeat, D. Bardet, K. Chubb, A. Dyrek, B. Edwards, K. Ohno, O. Venot (2025), Astronomy & Astrophysics 699, A219, doi:10.1051/0004-6361/202453186 | CC BY |
| S. Schleich, S. Boro Saikia, Q. Changeat, M. Güdel, A. Voigt, I. Waldmann (2025), Astronomy & Astrophysics 704, A223, doi:10.1051/0004-6361/202556553 | CC BY |
| Q. Changeat, K. H. Yip (2023), RAS Techniques and Instruments 2, 45-61, doi:10.1093/rasti/rzad001 | CC BY |
| N. Bachmann et al. (first author as shown on the publisher page) (2025), Astronomy & Astrophysics 700, A105, doi:10.1051/0004-6361/202555577 | CC BY |

## Container images of third-party servers

The platform runs two third-party servers as containers (`docker-compose.yml`; in the cloud deployment `scripts/mirror-third-party.sh`
copies the same images, byte for byte and by digest, into the project's own GitHub Container Registry). They are used
unmodified; their source code is published by their authors.

| Image (as pinned in `docker-compose.yml`) | Licence | Source |
|---|---|---|
| `rabbitmq:3.13.7-management` (RabbitMQ server) | Mozilla Public License 2.0 | https://github.com/rabbitmq/rabbitmq-server |
| `redis:8.2.12-alpine` (Redis Open Source 8) | Redis is offered under three licences: RSALv2, SSPLv1 and AGPLv3 (redis.io/legal/licenses, read 12 December 2026). The project uses it under the **AGPLv3** option, the one approved by the Open Source Initiative, without modification | https://github.com/redis/redis |

## Redoc

```text
The MIT License (MIT)

Copyright (c) 2015-present, Rebilly, Inc.
Copyright (c) 2021-present, Redocly Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## shadcn/ui

```text
MIT License

Copyright (c) 2023 shadcn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## rollup-plugin-visualizer

```text
The MIT License (MIT)

Copyright (c) 2016 Denis Bardadym

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Lighthouse (Apache License 2.0)

The text below is the licence file of the lighthouse 12.2.1 package. class-variance-authority is under the same
licence.

```text
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```
