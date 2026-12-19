// The Roth planner's calculations: one tax year, built on engine.js.
//
// engine.js is an unmodified copy of the Retirement Planner's calc engine and
// holds every tax table. Nothing here restates a bracket or a limit; to add a
// tax year, update engine.js. See README.md.
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./engine.js'));
  else root.RothMath = factory(root.PlannerEngine);
})(typeof window !== 'undefined' ? window : globalThis, function (E) {
  'use strict';

  const BASE_YEAR = 2026; // the year engine.js counts table years from
  const TAX_YEARS = Object.keys(E.PUBLISHED_FIGURES.brackets.years).map(Number).sort();
  const AL_EXCLUSION_PER_PERSON = 6000; // age-65 retirement income, Code of Ala. 40-18-19
  const FEDERAL_MIN_DUE = 1000;         // IRC 6654(e)(1)
  const ALABAMA_MIN_DUE = 500;          // Form 2210AL, Part I line 6
  const HIGH_AGI = 150000;              // prior-year test rises to 110% above this
  const SEARCH_LIMIT = 500000;          // conversion search range when no balance is entered

  const num = (v) => (Number.isFinite(v) ? v : 0);
  const statusOf = (input) => (input.filingStatus === 'mfj' ? 'married_joint' : 'single');
  const published = (name, taxYear) => E.publishedFor(name, taxYear - BASE_YEAR).table;

  function rmdFor(balance, age, taxYear) {
    if (!balance || !age) return 0;
    return E.calculateRMD(balance, age, taxYear - age);
  }

  function bracketTop(filingStatus, taxYear, ratePercent) {
    const row = E.bracketsFor(filingStatus, taxYear - BASE_YEAR)
      .find(b => Math.round(b.rate * 100) === ratePercent);
    return row ? row.max : Infinity;
  }

  // Income in a year sets Medicare premiums two years later, and those tiers are
  // not published yet. The newest published table is the closest guide.
  function irmaaFor(magi, filingStatus, people) {
    const idx = E.LATEST_PUBLISHED_TAX_YEAR - BASE_YEAR;
    const now = E.calculateIRMAA(magi, filingStatus, idx);
    const base = E.calculateIRMAA(0, filingStatus, idx);
    const next = E.nextIRMAAThreshold(magi, filingStatus, idx);
    return {
      tier: now.tier,
      people,
      surcharge: (now.totalAnnual - base.totalAnnual) * people,
      firstThreshold: E.nextIRMAAThreshold(0, filingStatus, idx).threshold,
      nextThreshold: next ? next.threshold : null,
      room: next ? next.distance : 0,
      tableYear: E.LATEST_PUBLISHED_TAX_YEAR,
    };
  }

  function alabamaFor({ agi, taxableSS, pension, retirementIncome, count65, filingStatus, taxYear, federalTax }) {
    // The exclusion only reaches taxable retirement income, so it is applied
    // here; the engine would take it off any income (hence the ages of 0).
    const exclusion = Math.min(AL_EXCLUSION_PER_PERSON * count65, retirementIncome);
    const detail = {};
    const tax = E.calculateStateTax(agi - exclusion, 'Alabama', filingStatus, taxYear - BASE_YEAR, 0.03,
      taxableSS, pension, { federalTaxPaid: federalTax, primaryAge: 0, spouseAge: 0, detail });
    const alAGI = Math.max(0, agi - exclusion - taxableSS - pension);
    return {
      tax, alAGI, exclusion,
      stdDeduction: E.getAlabamaStandardDeduction(alAGI, filingStatus),
      exemption: E.ALABAMA_PERSONAL_EXEMPTION[filingStatus],
      federalTaxDeduction: federalTax,
      taxableIncome: num(detail.taxableIncome),
    };
  }

  // One full year: federal return, Alabama return, Medicare tier.
  function calculate(input) {
    const taxYear = input.taxYear;
    const filingStatus = statusOf(input);
    const isMFJ = filingStatus === 'married_joint';
    const age = num(input.age);
    const spouse65 = isMFJ && !!input.spouse65;
    const roth = num(input.roth);
    const pension = num(input.pension);
    const dividends = num(input.dividends);
    const qualified = Math.min(num(input.qualifiedDividends), dividends);
    const k1 = num(input.k1Income);

    const qcdLimit = published('qcd', taxYear);
    const tooYoungForQCD = age > 0 && age < E.QCD_START_AGE;
    const qcdApplied = tooYoungForQCD ? 0 : Math.min(num(input.qcds), num(input.rmds), qcdLimit);
    const taxableRMD = num(input.rmds) - qcdApplied;

    const ret = E.computeTaxReturn({
      taxYear, filingStatus, state: 'None',
      people: isMFJ ? [{ age }, { age65: spouse65 }] : [{ age }],
      w2: { wages: num(input.wages) },
      income: {
        taxableInterest: num(input.interest),
        ordinaryDividends: dividends,
        qualifiedDividends: qualified,
        iraDistributions: taxableRMD + roth,
        pensions: pension,
        socialSecurityBenefits: num(input.ss),
        longTermGain: num(input.capGains),
      },
      k1s: k1 > 0 ? [{ label: 'K-1', isPassive: true, boxes: { b1_ordinaryBusiness: k1, b20z_qbi: k1 } }] : [],
      deductions: { mode: 'standard' },
    });
    const line = (n) => ret.lines[n].amount;

    const agi = line('11');
    const taxSSAmt = line('6b');
    const taxableIncome = line('15');
    const incomeTax = line('16');
    const niit = ret.schedules.two.niit;
    const additionalMedicare = ret.schedules.two.additionalMedicare;
    const taxOwed = line('24');

    // Gains and qualified dividends sit on top of ordinary income at their own
    // rates, so only the ordinary part uses up bracket room.
    const preferential = Math.min(num(input.capGains) + qualified, taxableIncome);
    const ordinaryTaxable = taxableIncome - preferential;
    const brackets = E.bracketsFor(filingStatus, taxYear - BASE_YEAR);
    const bracket = brackets.find(b => ordinaryTaxable <= b.max);

    const count65 = (age >= 65 ? 1 : 0) + (spouse65 ? 1 : 0);
    const stdDeduction = published('stdDeduction', taxYear)[filingStatus];
    const per65 = published('age65Deduction', taxYear)[filingStatus];
    const over65Extra = per65 * count65;
    const totalDeduction = line('12');

    const al = alabamaFor({
      agi, taxableSS: taxSSAmt, pension, retirementIncome: taxableRMD + roth, count65,
      filingStatus, taxYear, federalTax: incomeTax + niit,
    });

    // Premiums two years out: anyone 63 or older this year will be on Medicare.
    const medicarePeople = (age >= 63 ? 1 : 0) + (spouse65 ? 1 : 0);
    const irmaa = irmaaFor(agi, filingStatus, medicarePeople);

    const combinedTax = taxOwed + al.tax;
    return {
      taxYear, isMFJ, count65, per65,
      provisionalIncome: agi - taxSSAmt + num(input.ss) / 2,
      taxSSAmt, taxSSPct: num(input.ss) > 0 ? Math.round(taxSSAmt / input.ss * 100) : 0,
      qcdLimit, qcdApplied, taxableRMD,
      agi, stdDeduction, over65Extra,
      seniorDeduction: Math.max(0, totalDeduction - stdDeduction - over65Extra),
      seniorDeductionMax: E.seniorDeduction(count65, taxYear, 0, filingStatus),
      totalDeduction, qbiDeduction: line('13'),
      taxableIncome, ordinaryTaxable, preferential,
      incomeTax, niit, additionalMedicare, taxOwed,
      effectiveRate: agi > 0 ? taxOwed / agi : 0,
      marginalRate: ordinaryTaxable > 0 ? Math.round(bracket.rate * 100) : 0,
      al, irmaa, medicarePeople,
      combinedTax, combinedEffRate: agi > 0 ? combinedTax / agi : 0,
    };
  }

  // The most that can still be converted: the balance less the year's RMD,
  // which has to come out first and cannot be converted.
  function convertible(input) {
    const balance = num(input.accountValue);
    return balance > 0 ? Math.max(0, balance - num(input.rmds)) : null;
  }

  // Extra conversion that brings ordinary taxable income exactly to the top of
  // the bracket. Solved on the full return, because a conversion also makes more
  // Social Security taxable and can shrink the senior deduction.
  function bracketRoom(input, ratePercent) {
    const top = bracketTop(statusOf(input), input.taxYear, ratePercent);
    const at = (extra) => calculate({ ...input, roth: num(input.roth) + extra }).ordinaryTaxable;
    if (at(0) >= top) return { top, room: 0 };
    let lo = 0, hi = top + 200000;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (at(mid) <= top) lo = mid; else hi = mid;
    }
    return { top, room: Math.floor(lo + 0.005) };
  }

  const yearCost = (r) => r.combinedTax + r.irmaa.surcharge;

  // What each extra slice of conversion costs, starting from no conversion.
  function conversionLadder(input, { step = 10000, rows = 15 } = {}) {
    const limit = convertible(input);
    const out = [];
    const base = calculate({ ...input, roth: 0 });
    let prev = base;
    for (let i = 1; i <= rows; i++) {
      const from = (i - 1) * step;
      const to = limit === null ? i * step : Math.min(i * step, limit);
      if (to <= from) break;
      const r = calculate({ ...input, roth: to });
      const federal = r.taxOwed - prev.taxOwed;
      const alabama = r.al.tax - prev.al.tax;
      const medicare = r.irmaa.surcharge - prev.irmaa.surcharge;
      const notes = [];
      if (r.marginalRate > prev.marginalRate) notes.push(`Reaches the ${r.marginalRate}% bracket`);
      if (r.taxSSAmt - prev.taxSSAmt > 1) notes.push('More Social Security taxed');
      if (prev.seniorDeduction - r.seniorDeduction > 1) notes.push('Senior deduction shrinks');
      if (medicare > 1) notes.push('Higher Medicare premiums');
      if (r.niit - prev.niit > 1) notes.push('3.8% investment income tax');
      if (r.preferential > 0 && gainsTax(r) - gainsTax(prev) > 1) notes.push('Gains taxed more');
      out.push({
        from, to, federal, alabama, medicare,
        rate: (federal + alabama + medicare) / (to - from),
        totalCost: yearCost(r) - yearCost(base),
        notes,
      });
      prev = r;
    }
    return out;
  }

  const gainsTax = (r) => E.calculateCapitalGainsTax(r.preferential, r.taxableIncome,
    r.isMFJ ? 'married_joint' : 'single', r.taxYear - BASE_YEAR);

  // The conversion that saves the most if the same dollars would otherwise be
  // taxed at `laterRate` (a fraction). Searches every amount rather than stopping
  // at the first expensive slice, since costs can spike and then fall back.
  function bestConversion(input, laterRate) {
    const limit = convertible(input);
    const max = limit === null ? SEARCH_LIMIT : Math.min(limit, 5000000);
    const base = yearCost(calculate({ ...input, roth: 0 }));
    const costAt = (x) => yearCost(calculate({ ...input, roth: x })) - base;
    let best = { amount: 0, saving: 0, cost: 0 };
    const tryAmount = (x) => {
      const cost = costAt(x);
      const saving = laterRate * x - cost;
      if (saving > best.saving + 0.01) best = { amount: x, saving, cost };
    };
    const scan = (from, to, step) => {
      for (let x = Math.max(0, from); x < Math.min(max, to); x += step) tryAmount(x);
    };
    const coarse = Math.max(1000, Math.ceil(max / 500 / 1000) * 1000);
    scan(0, max, coarse);
    tryAmount(max);
    for (let width = coarse; width > 1;) {
      const step = Math.max(1, Math.floor(width / 20));
      const centre = best.amount;
      scan(centre - width, centre + width + 1, step);
      width = step;
    }
    const atBest = calculate({ ...input, roth: best.amount });
    return {
      ...best,
      // One more dollar of income than planned would raise Medicare premiums.
      nearMedicareTier: best.amount > 0 && atBest.medicarePeople > 0
        && atBest.irmaa.nextThreshold !== null && atBest.irmaa.room < 1000,
      rate: best.amount > 0 ? best.cost / best.amount : 0,
      atBalanceLimit: limit !== null && best.amount >= max && max > 0,
      atSearchLimit: limit === null && best.amount >= max,
    };
  }

  // Quarterly payments. Federal and Alabama are separate obligations with
  // separate tests, so each takes its own lesser-of. A prior-year figure of null
  // means "not entered"; 0 is a real answer.
  function estimatedTax(result, { priorFed = null, priorAL = null, priorAGI = null } = {}) {
    const test = (current, prior, agiForTest, minimumDue) => {
      const currentTest = current * 0.9;
      const priorRate = agiForTest > HIGH_AGI ? 1.1 : 1;
      const priorTest = prior === null ? null : prior * priorRate;
      const needed = current >= minimumDue;
      const annual = !needed ? 0 : priorTest === null ? currentTest : Math.min(currentTest, priorTest);
      return { needed, currentTest, priorRate, priorTest, annual, quarterly: annual / 4,
               usesPrior: needed && priorTest !== null && priorTest < currentTest };
    };
    // The IRS looks at last year's AGI for the 110% rule; Alabama looks at this year's.
    const federal = test(result.taxOwed, priorFed, priorAGI === null ? result.agi : priorAGI, FEDERAL_MIN_DUE);
    const alabama = test(result.al.tax, priorAL, result.al.alAGI, ALABAMA_MIN_DUE);
    return { federal, alabama, annual: federal.annual + alabama.annual,
             quarterly: federal.quarterly + alabama.quarterly };
  }

  return { TAX_YEARS, rmdFor, bracketTop, calculate, convertible, bracketRoom,
           conversionLadder, bestConversion, estimatedTax };
});
