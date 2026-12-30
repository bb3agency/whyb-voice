# Reading a website, a file and the owner's own words

D-1348 to D-1351. Founder, 30 Dec 2026: *"let's say if I give the raw link of the website … can it
navigate through pages and can it get everything?"*, *"it can be summarized instead of all the raw
script being shown there"*, *"we can give an option to add knowledge during the onboarding itself.
It is optional, not mandatory"*, *"that would be charged under the client's monthly quota"*.

## 1. A whole website (D-1348)

An address is given once. `POST /v1/kb/sites {url}` keeps a `kb_sites` row (one per host per
client) and queues `read_kb_site {tenant_id, site_id}`. The job finds the pages, ranks them, and
adds each as an ordinary link (`kb_uploads.site_id`), so approval, publishing, re-reading and
removal are the link's own and there is one kind of page.

**Finding.** `robots.txt` (RFC 9309: 4xx means no rule, 5xx means keep out; our agent token and `*`),
its `Sitemap:` lines, `/sitemap.xml` and `/sitemap_index.xml`, and always the home page's own links,
because small sites mostly have no sitemap. Same site only (`www.` and bare are one), at most two
links from home.

**Choosing.** By address and link text: home, about, services and products, prices, contact and
branches, questions, delivery and refund rules. Left out: signing in, carts, search, tags, archives,
privacy and terms, files. At most three pages of one repeated address pattern (a doctor list); a
pattern is repeated from seven addresses, so a business's own few service pages are all read. One
page of each sort is taken before a second of any. The words that rank a page are data
(`packages/shared/.../page_words.json`), never code.

**Fetching.** Only through `kb_ingest.open_page`: `assert_public_http_url` on every page and every
redirect, never a library's own downloader. Bounds: 2 at a time, a second between starts, 2 MB a
page, 10 sitemaps, HTML only, and for each job 25 MB and 3 minutes; pages chosen and not reached are
read by a further job, three at most. A refusal (403, 429, a bot check) is said to the owner and
never worked around. Each page is asked for once: the job stores the words it read and puts all the
pages on the agents together, so a site refreshes them once and not once a page. The daily link sweep
re-reads a site's page every week, "Read again" at once.

**Cleaning** (every link, not only a site's). Menus, sign-in boxes, forms, pop-ups, cookie notices
and hidden parts go; telephone, email, address and hours are taken from the header, the footer and
the page's structured data first, since that is where they stand. Across a site, a block on half its
pages or more is kept once, under the home page.

**What the owner sees.** One row: the site, how many pages, and what it says in short. Its pages
behind a tap, each removable. "Read more pages" up to the console's most. A campaign or an inbound
line picks a website as one source, and pages found later are part of that pick (`kb/picks.py`).

### Contract

```
SiteOut {
  id, home_url, host,
  state: "reading" | "ready" | "failed", detail: str | null,
  pages_read: int, pages_found: int,         # found = worth reading, kept or not
  can_read_more: bool,
  pages: [ {upload_id, source_id, name, url, read_state, digest_state} ],
  digest: Digest | null, digest_state: "writing" | "ready" | "failed" | "no_allowance" | null,
  read_at, created_at
}
POST   /v1/kb/sites            {url}      201 SiteOut   (again for a host already held: read again;
                                                        a page given while it is read: read after it)
GET    /v1/kb/sites                       200 SiteOut[]
POST   /v1/kb/sites/{id}/read  {more: bool}  200 SiteOut   read again, or further
DELETE /v1/kb/sites/{id}                  204   the site and every page read from it
UploadOut gains site_id, digest, digest_state. GET /v1/kb/uploads leaves a site's pages in the list
with site_id set; the screen groups them.
```

All under the permission and review rule links have (`requires_kb_curation`,
`goes_live_without_review`).

## 2. What a source says, in short (D-1349)

Every file, page and site gets a digest once its words are stored, written by the client's own AI
allowance (`ASSIST_FEATURE_KNOWLEDGE_DIGEST`; none left is `no_allowance`, and the full text stands
alone).

```
Digest {
  about: str,                       # one or two plain sentences
  written_for: "callers" | "investors" | "staff" | "unclear",
  private: bool,                    # the source calls itself confidential, or is plainly internal
  points: [ {topic, text} ]         # topic: offer, price, who_for, place, hours, contact, how,
}                                   #        rules, other. Each checked against the source.
```

The full text is still what calls search: a summary in its place loses the exact price. The digest is
what people read, and what the company training and the scripts are written from first. A source
written for investors or staff, or marked confidential, is said so on its row, with one question:
should agents use it on calls? `PUT /v1/kb/uploads/{id}/use-on-calls {use}` answers it;
`UploadOut.calls_use` is `asked`, `yes`, `no` or null (nothing to ask). The answer is about the item:
a version on its way to the agents or waiting for approval is held to it, and so is a page found
later on a website whose every page is kept off.

## 3. The owner's own words (D-1350)

`first_runs.reading` (`apps/api/first_run/reading.py`): what the business is, what it sells, who
buys, who is on the phone, what these calls are for. The first campaign's goal is the reading's, not
the paragraph; the questions ask what those calls still lack; nothing written for the public of a
trade (a clinic's symptoms, an emergency step) reaches calls to other businesses.

`FirstRunOut` gains `understood: {people: str, task: str} | null`.

A description saved before this, or while no model answered, is read later by itself where a draft
was written from it (`workers/first_run_left`, D-1357).

## 4. Knowledge while signing up (D-1351)

The first step has one optional part, "Tell it more about your business": files, a website, a typed note.
`FirstRunOut` gains `websites: SiteOut[]`. The questions wait up to a
minute for what is still being read; the first script does not wait. Knowledge read after that,
also while the script is being written, writes the first script again (three times at most) while it is
still Pip's and its work is still a draft.
