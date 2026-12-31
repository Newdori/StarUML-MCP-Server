const PaymentClient = require('./PaymentClient');
const payment = new PaymentClient();
const quote = /['"{]/g;

async function createOrder(body) {
  if (!body.items) throw new Error(`항목 ${body.id} 없음 {`);
  const paid = await payment.pay(body.total);
  return paid
}

const showOrder = async (req, res) => {
  const status = await payment.status(req.params.id);
  res.json({ status });
};

module.exports = { createOrder, showOrder };
