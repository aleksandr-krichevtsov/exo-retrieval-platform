# Database schema {.appendix #app:db-schema}

@@fig:schema-identity, @@fig:schema-catalog, @@fig:schema-retrieval and @@fig:schema-registry show all 36 tables with their columns. The images are drawn by a script from the description that was generated from the running database. PK marks a primary key, FK a foreign key and UQ a unique value. REF marks the identifier of a row in another schema, which has no foreign key on purpose. An arrow leads from a foreign key to the table it refers to. The tables *outbox* and *inbox* hold messages that wait to be sent and the numbers of messages already handled.

:::figure fig:schema-identity schema-identity.png 13.4cm
Schema identity: accounts, roles, deletion requests, log of actions
:::

:::figure fig:schema-catalog schema-catalog.png 16.9cm
Schema catalog: datasets, licences, splits, models and their versions
:::

:::figure fig:schema-retrieval schema-retrieval.png 16.4cm
Schema retrieval: spectra, batches, jobs, messages
:::

:::figure fig:schema-registry schema-registry.png 16.4cm
Schema registry: results, provenance, visibility, exports, messages
:::
