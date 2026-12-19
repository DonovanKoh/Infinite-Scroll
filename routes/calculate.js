const express = require('express');
const router = express.Router();


// Compound interest calculation API
router.post('/api/calculate', (req, res) => {
  const { principal, rate, years, timesPerYear } = req.body; //object destructuring shorthand

  if ([principal, rate, years, timesPerYear].some(v => v == null)) {
    return res.status(400).json({ error: 'Missing input values' });
  }

  const r = rate / 100;
  const amount = principal * Math.pow(1 + r / timesPerYear, timesPerYear * years);
  const interest = amount - principal;

  res.json({ finalAmount: amount.toFixed(2), interestEarned: interest.toFixed(2) });
});

let goals = []; // In-memory storage for financial goals

router.post('/api/financial-goal', (req, res) => {
  const { principal, rate, years, timesPerYear, goalName } = req.body;
  if ([principal, rate, years, timesPerYear, goalName].some(v => v == null)) {
    return res.status(400).json({ error: 'Missing fields' });
  }
  const amount = principal * Math.pow(1 + rate / timesPerYear, timesPerYear * years);
  const goal = {
    id: Date.now().toString(),
    principal,
    rate,
    years,
    timesPerYear,
    goalName,
    amount: amount.toFixed(2)
  };
  goals.push(goal);
  res.status(201).json(goal);
});

router.get('/api/financial-goal', (req, res) => {
  res.json(goals);
});

router.put('/api/financial-goal', (req, res) => {
  const { id, updates } = req.body;
  const index = goals.findIndex(goal => goal.id === id);
  if (index === -1) return res.status(404).json({ error: 'Goal not found' });
  goals[index] = { ...goals[index], ...updates };
  res.json(goals[index]);
});

router.delete('/api/financial-goal', (req, res) => {
  const { goalId } = req.body;
  goals = goals.filter(goal => goal.id !== goalId);
  res.json({ success: true });
});


module.exports = router;