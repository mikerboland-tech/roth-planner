# Tax & Roth Conversion Estimator

A one-year federal and Alabama tax calculator that shows what a Roth conversion
really costs. Everything runs in the browser; saved scenarios stay in that
browser unless you export them.

## Files

| File | What it is |
|---|---|
| `index.html` | The page |
| `roth-math.js` | This app's calculations: bracket room, conversion costs, estimated payments |
| `engine.js` | Tax tables and tax return, copied unchanged from the [Retirement Planner](https://github.com/mikerboland-tech/retirement-planner) |
| `tests/run-tests.cjs` | Checks: `node tests/run-tests.cjs` |

The page needs all three of `index.html`, `roth-math.js` and `engine.js` in the same folder.

## Updating the tax figures

`engine.js` is from Retirement Planner v2.68.0 (commit `a770d49`). Don't edit it
here. Update it there, copy the new file over this one, and run the checks. A
newly published tax year then appears in the year switch; add its payment due
dates to `DUE_DATES` in `index.html`.

## What it leaves out

Itemized deductions, tax credits, the alternative minimum tax, tax-exempt
interest and tax already withheld. Planning estimates only, not tax advice.

Copyright (c) 2026 Mike Boland. All rights reserved.
