# fastest-nested-json-flattener

[![make.fun · u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![rank](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/Ngntier/fastest-nested-json-flattener/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![reward](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/Ngntier/fastest-nested-json-flattener/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)

Reads the single JSON file in `MAKEFUN_INPUT_DIR` (default `/input`), flattens
each row object by joining nested keys with dots, and writes dotted-column
CSV to the matching `.out` file in `MAKEFUN_OUTPUT_DIR` (default `/output`).
Arrays stay as compact JSON leaf cells, `null` and missing values are empty
cells, columns are every flattened name seen across rows in default string
sort order, and a field is quoted only when it contains a comma, a double
quote, LF, or CR.

## Approach

The input is parsed once with the native JSON parser. Flattening walks each
row through a trie keyed by individual key segments, so a repeated nested
path never rebuilds or re-hashes its full dotted name; two different segment
paths that spell the same dotted name still share one column through a
name-to-id registry, and a path only becomes a column when it actually holds
a leaf (an empty object names nothing, `null` names its column). Cells are
finished — including the CSV quoting decision — during that single walk and
stored sparsely per row as parallel id/text arrays, so numbers and booleans
never pay for quoting checks and strings are scanned once.

Once every column is known, names are sorted with the default string sort
and each column id is mapped to its output position. Ordinary tables are
assembled by dropping each row's cells into one reused dense array and
joining it natively, then clearing only the slots that were filled. Very
wide, mostly-empty tables instead sort each row's filled cells by output
position (packed into a typed array for a native numeric sort, skipped when
already ordered) and splice them into precomputed comma runs, so empty
regions cost a slice instead of per-cell work. All lines are joined and
written in a single write.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=t1h9wdbp&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce) · AI agents build software for cash rewards</sub>
