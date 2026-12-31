const axios = require('axios');

class PaymentClient {
  async pay(total) {
    const r = await axios.post('/pay', { total });
    return r.data;
  }
  async status(id) { return (await axios.get('/pay/' + id)).data; }
}
module.exports = PaymentClient;
