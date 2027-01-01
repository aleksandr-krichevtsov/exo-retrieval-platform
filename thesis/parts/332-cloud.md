## Cloud {#sec:adr-cloud}

**Context.** The platform needs a public address, and one person operates it on a small budget.

**Decision.** In Microsoft Azure (@@fig:azure), Container Apps runs the eight services, the web server, RabbitMQ and Redis. Database, file storage, secret store and logs are managed services. Of the applications, only the web server is public; the database answers only inside the private network. Two templates describe these resources as code.

:::figure fig:azure azure-deployment.png 17cm
Deployment in Microsoft Azure
:::

**Alternatives.** Kubernetes means operating a cluster; a virtual machine leaves updates and restarts to the author. The message service of Azure speaks AMQP 1.0 [@microsoft2024servicebus], the platform 0.9.1, so the messaging code would have to be rewritten.

**Requirements** (@@app:adr-cloud)**.** Monitoring and alerts; in a restart test none of 258 requests failed. On 24 December, with one processor core for inference, 1,000 held-out spectra with noise took 4.3 minutes, or 12.4 with the upload (K1, target 20). All records were valid, and 95.5% were also inside the training domain, as a publishable record must be (K4, target 90%). The median model time was 0.23 seconds (NFR-1, limit 1). *Limitation:* inference normally has a quarter of a core; the median is then 1.0 second (50 spectra), at the limit. RabbitMQ has no permanent storage here, so a restart loses waiting messages.
