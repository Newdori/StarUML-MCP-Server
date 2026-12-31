package com.shop.pay;

@Component
public class PaymentClient {
    private RestTemplate restTemplate;

    public String pay(Long orderId, String memo) {
        return restTemplate.postForObject("https://pay.example/api", orderId, String.class);
    }

    public void refund(Long orderId) {
        restTemplate.delete("https://pay.example/api/" + orderId);
    }
}
