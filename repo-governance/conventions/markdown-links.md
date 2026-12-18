# Markdown Links

Every repository-authored Markdown file must keep its internal links valid. Resolve a relative link from the file that
contains it; its target must remain inside the repository and exist as a file or directory.

Fragments and query strings do not alter the target-file check. External and protocol links are outside this local
validation.

RHINO enforces the rule across repository-owned Markdown through:

```sh
./hippo run --class ephemeral --resource-tier standard --disk-path . -- ./rhino md internal-link validate
```

Update affected links in the same change as a move, rename, or deletion.
