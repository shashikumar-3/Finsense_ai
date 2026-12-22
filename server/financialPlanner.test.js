const test = require('node:test')
const assert = require('node:assert/strict')
const { futureValue, inflationAdjusted, monthlySummary, projectPlan, calculatePlanner, compareScenarios, buildPlannerExplanation, simulateLifeEvent, calculateFinancialIndependence } = require('./financialPlanner')

test('future value handles zero return and monthly compounding', () => {
  assert.equal(futureValue(1000, 100, 0, 12), 2200)
  assert.ok(futureValue(1000, 100, 12, 12) > 2200)
})

test('inflation adjustment preserves nominal and real values separately', () => {
  assert.ok(Math.abs(inflationAdjusted(110, 10, 12) - 100) < 1e-9)
})

test('cash-flow summary normalizes annual and weekly records', () => {
  const summary = monthlySummary([{ kind: 'income', amount: 12000, frequency: 'annual' }, { kind: 'expense', amount: 100, frequency: 'weekly' }, { kind: 'expense', amount: 50000, frequency: 'one_time' }])
  assert.equal(summary.income, 1000)
  assert.equal(summary.expenses, 100 * 52 / 12)
})

test('planner excludes incompatible asset currencies instead of combining unlike values', () => {
  const result = calculatePlanner({ profile: { currency: 'INR', age: 30, retirement_age: 60 }, assets: [{ name: 'INR savings', current_value: 1000, currency: 'INR' }, { name: 'USD account', current_value: 1000, currency: 'USD' }] })
  assert.equal(result.totalAssets, 1000)
  assert.equal(result.assetCoverage.excluded, 1)
})

test('planner output is deterministic for identical inputs except generated timestamp', () => {
  const input = { profile: { age: 30, retirement_age: 60, expected_return_percent: 8, inflation_percent: 6, essential_monthly_expenses: 20000 }, cashflows: [{ kind: 'income', amount: 50000, frequency: 'monthly' }, { kind: 'expense', amount: 20000, frequency: 'monthly' }], assets: [{ kind: 'emergency_fund', current_value: 30000 }], goals: [] }
  const left = calculatePlanner(input)
  const right = calculatePlanner(input)
  assert.deepEqual({ ...left, generatedAt: undefined }, { ...right, generatedAt: undefined })
  assert.equal(left.cashFlow.surplus, 30000)
  assert.equal(left.emergencyFund.shortfall, 30000)
})

test('projection limits and invalid values are rejected', () => {
  assert.throws(() => projectPlan({ currentSavings: -1 }), /Current savings/)
  assert.throws(() => futureValue(0, 0, Infinity, 1), /Annual return/)
})

test('scenario comparison uses the same base input and only explicit overrides', () => {
  const base = { profile: { age: 30, retirement_age: 60, expected_return_percent: 8, inflation_percent: 6 }, cashflows: [{ kind: 'income', amount: 50000, frequency: 'monthly' }, { kind: 'expense', amount: 20000, frequency: 'monthly' }], assets: [], goals: [] }
  const results = compareScenarios(base, [{ name: 'Conservative', overrides: { expected_return_percent: 4 } }, { name: 'Moderate', overrides: {} }])
  assert.equal(results.length, 2)
  assert.ok(results[1].endingNominal > results[0].endingNominal)
})

test('life events are hypothetical and do not mutate the base input', () => {
  const input = { profile: { age: 30, retirement_age: 60, expected_return_percent: 8, inflation_percent: 6 }, cashflows: [{ kind: 'income', amount: 100000, frequency: 'monthly' }], assets: [{ current_value: 100000 }] }
  const result = simulateLifeEvent(input, { name: 'Leave', months: 3, monthlyIncomeChange: -50000, oneOffCost: 10000 })
  assert.equal(result.event.name, 'Leave')
  assert.equal(input.assets[0].current_value, 100000)
  assert.ok(result.difference < 0)
})

test('financial independence estimate reports an insufficient horizon honestly', () => {
  const result = calculateFinancialIndependence({ profile: { essential_monthly_expenses: 10000, monthly_debt_payments: 0, expected_return_percent: 0 }, cashflows: [], assets: [] }, { maxYears: 1 })
  assert.equal(result.status, 'not_reached_within_horizon')
  assert.equal(result.targetAssets, 3000000)
})

test('profile-only baseline establishes realistic cash flow and future wealth', () => {
  const result = calculatePlanner({
    profile: {
      currency: 'INR',
      age: 25,
      retirement_age: 55,
      monthly_take_home: 75000,
      essential_monthly_expenses: 30000,
      monthly_debt_payments: 5000,
      emergency_months: 6,
      expected_return_percent: 8,
      inflation_percent: 6
    },
    cashflows: [],
    assets: [{ current_value: 100000 }],
    goals: []
  })

  assert.equal(result.cashFlow.income, 75000)
  assert.equal(result.cashFlow.expenses, 35000)
  assert.equal(result.cashFlow.surplus, 40000)
  assert.ok(result.projection.endingNominal > 50000000, 'Wealth projection should grow significantly with surplus')
  assert.equal(result.emergencyFund.target, 180000)
})

test('goal projection includes goal-specific contributions', () => {
  const targetDate = new Date(Date.now() + 12 * 30.4375 * 86400000).toISOString().slice(0, 10)
  const result = calculatePlanner({ profile: { age: 30, retirement_age: 40, expected_return_percent: 0, inflation_percent: 0 }, goals: [{ id: 'goal-1', name: 'Reserve', target_amount: 12000, current_amount: 0, monthly_contribution: 1000, target_date: targetDate }] })
  assert.equal(result.goals[0].projectedAmount, 12000)
  assert.equal(result.goals[0].status, 'on_track')
})

test('goal beyond the household horizon is explicit instead of using the last projection point', () => {
  const targetDate = new Date(Date.now() + 5 * 365 * 86400000).toISOString().slice(0, 10)
  const result = calculatePlanner({ profile: { age: 30, retirement_age: 31, expected_return_percent: 8, inflation_percent: 6 }, goals: [{ id: 'goal-2', name: 'Long goal', target_amount: 100000, current_amount: 0, target_date: targetDate }] })
  assert.equal(result.goals[0].status, 'beyond_horizon')
  assert.equal(result.goals[0].projectedAmount, null)
})

test('planner explanation reflects the calculated assumptions, source inputs, and goal shortfall', () => {
  const targetDate = new Date(Date.now() + 2 * 365 * 86400000).toISOString().slice(0, 10)
  const analysis = calculatePlanner({
    profile: { currency: 'INR', age: 30, retirement_age: 40, monthly_take_home: 50000, essential_monthly_expenses: 20000, monthly_debt_payments: 0, expected_return_percent: 6, inflation_percent: 4 },
    assets: [{ current_value: 100000, currency: 'INR' }],
    goals: [{ id: 'goal-short', name: 'Home deposit', target_amount: 10000000, current_amount: 0, monthly_contribution: 1000, target_date: targetDate }],
  })

  const explanation = buildPlannerExplanation(analysis)
  assert.match(explanation, /monthly surplus of INR 30,000\.00/)
  assert.match(explanation, /using profile take-home income/)
  assert.match(explanation, /6\.00%.*compounded monthly/)
  assert.match(explanation, /4\.00%/)
  assert.match(explanation, /INR 1,00,000\.00/)
  assert.match(explanation, /Home deposit: the model estimates .* toward a target of INR 1,00,00,000\.00, leaving a shortfall of/)
  assert.match(explanation, /goal-specific monthly contribution; it does not allocate the household surplus/)
  assert.match(explanation, /does not model market volatility, taxes, fees/)
  assert.doesNotMatch(explanation, /guaranteed|will reach|deterministic_fallback|Gemini|provider/i)
})

test('planner explanation calls out missing inputs and defaults actually used', () => {
  const analysis = calculatePlanner({})
  const explanation = buildPlannerExplanation(analysis)

  assert.match(explanation, /annual return assumption of 8\.00%/)
  assert.match(explanation, /annual inflation of 6\.00%/)
  assert.match(explanation, /Current savings or assets/)
  assert.match(explanation, /Age or retirement age; missing values use age 30 and retirement age 60/)
  assert.match(explanation, /Expected annual return; the planner defaulted to 8%/)
  assert.match(explanation, /Inflation; the planner defaulted to 6%/)
  assert.match(explanation, /No goals were supplied/)
})

test('planner explanation keeps unavailable projection values distinct from zero', () => {
  const explanation = buildPlannerExplanation({
    currency: 'INR',
    cashFlow: { income: 0, expenses: 0, surplus: 0 },
    inputCoverage: { incomeSource: null, expenseSource: null, missingInputs: ['Monthly income'] },
    totalAssets: 0,
    assetCoverage: { included: 0, excludedAssets: [], estimated: 0 },
    projection: {
      endingNominal: null,
      endingReal: null,
      totalContributions: null,
      investmentGrowth: null,
      assumptions: {
        annualReturnPercent: 8,
        annualInflationPercent: 6,
        realAnnualReturnPercent: 1.89,
        monthlyContribution: 0,
        years: 10,
      },
    },
    goals: [{
      name: 'Education',
      status: 'shortfall',
      projectedAmount: null,
      targetAmount: 100,
      shortfall: null,
    }],
    emergencyFund: { shortfall: 0 },
    alerts: [],
  })

  assert.match(explanation, /no verified monthly surplus or deficit/)
  assert.match(explanation, /the model estimates unavailable toward a target of INR 100\.00, leaving a shortfall of unavailable/)
  assert.doesNotMatch(explanation, /INR 0\.00/)
})
