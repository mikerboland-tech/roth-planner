// node tests/run-tests.cjs
// Expected figures are worked by hand from the published tables, shown beside
// each case, so a mistake in the engine or the wiring cannot confirm itself.
'use strict';
const fs = require('fs');
const path = require('path');
const M = require('../roth-math.js');

let passed = 0, failed = 0;
const ok = (cond, label, detail = '') => {
  if (cond) { passed++; return; }
  failed++; console.log(`FAILED: ${label} ${detail}`);
};
const near = (actual, expected, label, tolerance = 1) =>
  ok(Math.abs(actual - expected) <= tolerance, label, `expected ${expected}, got ${actual}`);

const single = { taxYear: 2026, filingStatus: 'single', age: 79 };
const couple = { taxYear: 2026, filingStatus: 'mfj', age: 79, spouse65: true };

// ── Federal ──────────────────────────────────────────────────────────────────
{
  // $100,000 pension + $40,000 RMD. Deductions 32,200 + 2 x 1,650 + 2 x 6,000 = 47,500.
  // Taxable 92,500: 10% of 24,800 + 12% of 67,700 = 10,604. Room 100,800 - 92,500.
  const i = { ...couple, pension: 100000, rmds: 40000 };
  const r = M.calculate(i);
  near(r.taxableIncome, 92500, 'couple: taxable income');
  near(r.taxOwed, 10604, 'couple: 2026 joint brackets');
  near(r.seniorDeduction, 12000, 'couple: a senior deduction each');
  near(M.bracketRoom(i, 12).room, 8300, 'couple: room in the 12% bracket');
  near(M.calculate({ ...i, spouse65: false }).taxableIncome, 92500 + 1650 + 6000, 'couple: one spouse under 65');
}
{
  // Gains under the 2026 zero-rate ceiling ($49,450) are untaxed: 60,000 - 24,150 = 35,850.
  const r = M.calculate({ ...single, pension: 20000, capGains: 40000 });
  near(r.taxableIncome, 35850, 'gains: taxable income');
  near(r.taxOwed, 0, 'gains: 0% rate');
  // $100,000 pension + $20,000 gains. Senior deduction 6,000 - 6% of 45,000 = 3,300.
  // Deductions 21,450; ordinary 78,550: 1,240 + 4,560 + 22% of 28,150 = 11,993; gains 15% = 3,000.
  near(M.calculate({ ...single, pension: 100000, capGains: 20000 }).taxOwed, 14993, 'gains: 15% rate');
  near(M.calculate({ ...single, pension: 100000, dividends: 20000, qualifiedDividends: 20000 }).taxOwed, 14993,
    'qualified dividends are taxed like gains');
  near(M.calculate({ ...single, pension: 100000, dividends: 20000 }).taxOwed, 11993 + 4400,
    'other dividends are ordinary income');
  ok(M.calculate({ ...single, dividends: 1000, qualifiedDividends: 5000 }).preferential <= 1000,
    'qualified dividends cannot exceed total dividends');
}
{
  // Social Security 30,000, pension 20,000, RMD 10,000. Provisional 45,000;
  // taxable 4,500 + 85% of 11,000 = 13,850. AGI 43,850, taxable 19,700, tax 1,240 + 876.
  const i = { ...single, ss: 30000, pension: 20000, rmds: 10000 };
  const r = M.calculate(i);
  near(r.provisionalIncome, 45000, 'provisional income');
  near(r.taxSSAmt, 13850, 'taxable Social Security');
  near(r.taxOwed, 2116, 'single tax');
  const { room } = M.bracketRoom(i, 12);
  near(room, 19050, 'room counts the Social Security a conversion makes taxable');
  ok(M.calculate({ ...i, roth: room }).ordinaryTaxable <= 50400, 'the room stays in the bracket');
  ok(M.calculate({ ...i, roth: room + 2 }).ordinaryTaxable > 50400, 'and is the most that does');
  near(M.bracketRoom({ ...i, roth: 5000 }, 12).room, 14050, 'room is what is left after the entered conversion');
}
// K-1: 20% of 50,000 deducted. Pension 60,000: AGI 110,000, deductions 22,050.
near(M.calculate({ ...single, pension: 60000, k1Income: 50000 }).qbiDeduction, 10000, 'QBI deduction');
// NIIT: AGI 250,000, 50,000 over $200,000; investment income 30,000 is the lesser.
near(M.calculate({ ...single, pension: 220000, interest: 30000 }).niit, 1140, 'net investment income tax');
// QCDs
near(M.calculate({ ...single, rmds: 150000, qcds: 150000 }).taxableRMD, 39000, '2026 QCD limit is $111,000');
near(M.calculate({ ...single, taxYear: 2027, rmds: 150000, qcds: 150000 }).taxableRMD, 36000, '2027 QCD limit is $114,000');
near(M.calculate({ ...single, age: 69, rmds: 5000, qcds: 5000 }).qcdApplied, 0, 'no QCD before 70');
// RMD: divisor 21.1 at 79; born 1954 starts at 73; born 1960 waits until 75.
near(M.rmdFor(211000, 79, 2026), 10000, 'RMD at 79');
near(M.rmdFor(100000, 72, 2026), 0, 'no RMD at 72 in 2026');

// ── Alabama ──────────────────────────────────────────────────────────────────
{
  // 100,000 pension (exempt) + 60,000 RMD. Federal: senior deduction gone to 900
  // (6,000 - 6% of 85,000), taxable 140,950: 1,240 + 4,560 + 12,166 + 24% of 35,250 = 26,426.
  // Alabama: 60,000 - 6,000 - 26,426 - 2,500 - 1,500 = 23,574; 110 + 5% of 20,574 = 1,138.70.
  const r = M.calculate({ ...single, pension: 100000, rmds: 60000 });
  near(r.taxOwed, 26426, 'Alabama case: federal');
  near(r.al.tax, 1138.7, 'Alabama: exclusion, federal deduction, $2,500 standard deduction');
  // No retirement income beyond the exempt pension, so there is nothing to exclude.
  near(M.calculate({ ...single, pension: 10000, interest: 40000 }).al.exclusion, 0, 'exclusion needs retirement income');
  near(M.calculate({ ...single, roth: 20000 }).al.exclusion, 6000, 'a conversion counts as retirement income');
  near(M.calculate({ ...single, interest: 10000 }).al.stdDeduction, 3000, 'single standard deduction tops out at $3,000');
  near(M.calculate({ ...couple, interest: 10000 }).al.stdDeduction, 8500, 'joint standard deduction tops out at $8,500');
}

// ── Medicare ─────────────────────────────────────────────────────────────────
{
  // Newest published (2027) tiers: $112,000 single. Tier 1 adds (293.10 - 209.40 + 15.40) x 12.
  const below = M.calculate({ ...single, pension: 112000 }), above = M.calculate({ ...single, pension: 112001 });
  near(below.irmaa.surcharge, 0, 'no surcharge at the threshold');
  near(above.irmaa.surcharge, 1189.2, 'one dollar over costs a full tier');
  near(M.calculate({ ...couple, pension: 230000 }).irmaa.surcharge, 2378.4, 'both spouses pay');
  near(M.calculate({ ...single, age: 62, pension: 150000 }).irmaa.surcharge, 0, 'not on Medicare in two years');
}

// ── Choosing a conversion ────────────────────────────────────────────────────
{
  const i = { ...single, ss: 30000, pension: 20000, rmds: 10000 };
  const rows = M.conversionLadder(i);
  const cost = (x) => { const r = M.calculate({ ...i, roth: x }); return r.combinedTax + r.irmaa.surcharge; };
  near(rows.reduce((s, r) => s + r.federal + r.alabama + r.medicare, 0), cost(150000) - cost(0), 'the slices add up to the whole');
  near(rows[14].totalCost, cost(150000) - cost(0), 'running total');

  // Checked against a dollar-hundred search of every amount.
  for (const rate of [0.12, 0.22, 0.27, 0.3, 0.37]) {
    let most = 0;
    for (let x = 0; x <= 500000; x += 100) most = Math.max(most, rate * x - (cost(x) - cost(0)));
    const best = M.bestConversion(i, rate);
    ok(best.saving >= most - 0.01, `best at ${rate} beats every other amount`, `${best.saving} < ${most}`);
    near(best.cost, cost(best.amount) - cost(0), `best at ${rate}: cost`);
  }
  near(112000 - M.calculate({ ...i, roth: M.bestConversion(i, 0.3).amount }).agi, 0, 'at 30% it stops at the Medicare threshold');

  ok(M.bestConversion(i, 0.3).nearMedicareTier, 'and warns that it is at the edge');
  ok(!M.bestConversion({ ...i, age: 60 }, 0.3).nearMedicareTier, 'no warning when Medicare is years away');

  const small = { ...i, accountValue: 50000 };
  near(M.convertible(small), 40000, 'the RMD cannot be converted');
  near(M.bestConversion(small, 0.5).amount, 40000, 'best stops at the balance');
  near(M.conversionLadder(small).at(-1).to, 40000, 'so does the table');
  ok(M.conversionLadder({ ...i, accountValue: 10000 }).length === 0, 'nothing left to convert');
}

// ── 2027 ─────────────────────────────────────────────────────────────────────
ok(M.TAX_YEARS.join() === '2026,2027', 'both published years are offered');
ok(M.bracketTop('single', 2027, 12) > M.bracketTop('single', 2026, 12), '2027 brackets are used');
ok(M.calculate({ ...couple, taxYear: 2027, pension: 140000 }).taxOwed
  < M.calculate({ ...couple, pension: 140000 }).taxOwed, 'the same income owes less in 2027');

// ── Estimated payments ───────────────────────────────────────────────────────
{
  const result = (taxOwed, alTax, agi = 100000) => ({ taxOwed, agi, al: { tax: alTax, alAGI: 50000 } });
  let e = M.estimatedTax(result(20000, 2000), { priorFed: 10000, priorAL: 5000 });
  near(e.federal.annual, 10000, 'federal uses the lower prior year');
  near(e.alabama.annual, 1800, 'Alabama uses its own test');
  near(e.quarterly, (10000 + 1800) / 4, 'the total is the two added');
  near(M.estimatedTax(result(20000, 0), { priorFed: 10000, priorAGI: 160000 }).federal.annual, 11000, '110% over $150,000');
  near(M.estimatedTax(result(20000, 0, 200000), { priorFed: 10000, priorAGI: 90000 }).federal.annual, 10000, 'on last year\'s AGI');
  near(M.estimatedTax(result(20000, 0)).federal.annual, 18000, 'blank prior year falls back to 90%');
  near(M.estimatedTax(result(20000, 0), { priorFed: 0 }).federal.annual, 0, 'a zero prior year is a real answer');
  near(M.estimatedTax(result(999, 499)).annual, 0, 'small amounts need no payments');
  near(M.estimatedTax(result(0, 500)).alabama.annual, 450, 'Alabama starts at $500');
}

// ── The page ─────────────────────────────────────────────────────────────────
{
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  ok(html.indexOf('src="engine.js"') < html.indexOf('src="roth-math.js"'), 'the engine loads first');
  const due = [...html.matchAll(/"((?:January|April|June|September) \d+, \d{4})"/g)].map(m => new Date(m[1]));
  ok(due.length === 8 && due.every(d => d.getDay() !== 0 && d.getDay() !== 6), 'no due date falls on a weekend');
}

// No input should produce a broken number.
for (const taxYear of M.TAX_YEARS) for (const filingStatus of ['single', 'mfj']) for (const age of [0, 50, 64, 79, 100]) {
  for (const x of [0, 1, 45000, 260000, 900000]) {
    const i = { taxYear, filingStatus, age, spouse65: true, ss: x / 4, pension: x / 3, rmds: x / 5, capGains: x, k1Income: x / 2, roth: x };
    const r = M.calculate(i);
    ok([r.taxOwed, r.al.tax, r.agi, r.irmaa.surcharge, M.bracketRoom(i, 24).room].every(v => Number.isFinite(v) && v >= 0),
      'finite results', JSON.stringify(i));
  }
}

console.log(failed ? `${failed} FAILED, ${passed} passed` : `All ${passed} checks passed`);
process.exit(failed ? 1 : 0);
