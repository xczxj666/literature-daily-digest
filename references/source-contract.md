# Source Candidate Contract

`xmol_candidates.json`, `wos_candidates.json`, and `google_scholar_candidates.json` are optional arrays. Each entry must contain:

```json
{
  "doi": "10.xxxx/example",
  "title": "Paper title",
  "date": "YYYY-MM-DD",
  "venue": "Journal",
  "authors": "Author A; Author B",
  "abstract": "Abstract or snippet",
  "url": "https://doi.org/10.xxxx/example",
  "toc_image_url": "https://...",
  "oa": false
}
```

The browser adapter must reject entries without a DOI or ISO publication date. X-MOL records use source `X-MOL`; Web of Science records use source `Web of Science`; Google Scholar records use source `Google Scholar`.
