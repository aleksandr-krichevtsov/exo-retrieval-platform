# Pagination

## Which lists are paged

| Endpoint | How the list is returned |
|---|---|
| `GET /api/registry/results` (own results) | **Paged**: `limit`, `offset`, answer `{ total, items }` |
| `GET /api/registry/registry/results` (registry search) | **Paged**: `limit`, `offset`, answer `{ total, items }` |
| `GET /api/retrieval/spectra` | Whole list, newest first, at most the 200 newest |
| `GET /api/retrieval/batches` | Whole list, newest first, at most the 100 newest |
| `GET /api/catalog/datasets`, `/parameters`, `/model-versions` | Whole list (reference data, a few rows) |

## Offset pagination

| Parameter | Default | Allowed | Meaning |
|---|---|---|---|
| `limit` | 20 | 1–100 | Items per page |
| `offset` | 0 | 0 or more | Items to skip |
| `order` (own results only) | `newest` | `newest`, `oldest` | Order by creation time |

The answer holds the number of all matching results and one page of them:

```bash
curl "http://localhost:8080/api/registry/results?limit=2&offset=0&order=newest" -H "Authorization: Bearer $TOKEN"
```

```json
{"total": 87, "items": [ { "id": "…", … }, { "id": "…", … } ]}
```

(A real answer of the sandbox, the two items shortened; `total` depends on your data.)

Reading every page:

```js
const all = [];
for (let offset = 0; ; offset += 100) {
  const page = await api('GET', `/api/registry/results?limit=100&offset=${offset}`, { token });
  all.push(...page.items);
  if (offset + page.items.length >= page.total) break;
}
```

Filters are applied before paging, and `total` counts the filtered results: own results by `inDistribution`;
registry search by `q`, `modelVersionId`, `inDistribution`, `parameterId` with `min` / `max`.

`limit` above 100 or a negative `offset` is refused with `400` and the rule in `message`
(`"limit must not be greater than 100"`).

## Why offset, and its limits

Own results are sorted by the time they were stored (`order`), the registry search by the time they were shared,
newest first; both change slowly: new results are added, shared results never change and are never deleted (the
database freezes them). Offset paging lets the interface show "page 3 of 7" and jump to any page,
which the curator's registry table needs, and `total` comes from the same query.

The known weakness: when a new result is added while a client reads page by page, newest first, every item moves one
place down, so the next page repeats one item. A client that reads all its own results should use `order=oldest`
(new items then appear only at the end); in the registry search, which has no `order`, it should drop duplicates by
`id`. Cursor pagination (`after=<id>`) would remove this
and is the planned change if the lists grow large ([Changelog](../CHANGELOG.md), "Planned").
