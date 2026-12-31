package com.shop.order;

import org.springframework.web.bind.annotation.*;

/** 주문 API */
@RestController
@RequestMapping("/orders")
public class OrderController {
    private final OrderService orderService;

    public OrderController(OrderService orderService) {
        this.orderService = orderService;
    }

    /** 주문을 생성한다. */
    @PostMapping
    @PreAuthorize("hasRole('CUSTOMER')")
    public ResponseEntity<OrderResponse> create(@RequestBody OrderRequest request) {
        return ResponseEntity.ok(orderService.createOrder(request));
    }

    /** 주문을 취소한다. */
    @DeleteMapping("/{id}")
    @PreAuthorize("hasRole('CUSTOMER')")
    public void cancel(@PathVariable Long id) {
        orderService.cancelOrder(id);
    }

    /** 전체 주문 현황을 조회한다. */
    @RequestMapping(value = {"/all", "/list"}, method = RequestMethod.GET)
    @PreAuthorize("hasRole('ADMIN')")
    public List<Order> findAll() {
        return orderService.findAll();
    }
}
