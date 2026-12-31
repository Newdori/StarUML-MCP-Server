package com.shop.order;

public interface OrderService {
    OrderResponse createOrder(OrderRequest request);
    void cancelOrder(Long id);
    List<Order> findAll();
}
