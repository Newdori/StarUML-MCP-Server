const express = require('express');
const orderService = require('../services/orderService');
const { requireLogin } = require('../services/auth');
const router = express.Router();

router.post('/orders', requireLogin, async (req, res) => {
  const order = await orderService.createOrder(req.body);
  res.status(201).json(order);
});

router.get('/orders/:id', orderService.showOrder);

module.exports = router;
