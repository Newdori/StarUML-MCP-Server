package com.shop.order;

@Service
public class OrderServiceImpl implements OrderService {
    private final OrderRepository orderRepository;
    private final PaymentClient paymentClient;
    private final StockService stockService;
    private int retryCount = 3;

    public OrderServiceImpl(OrderRepository orderRepository, PaymentClient paymentClient, StockService stockService) {
        this.orderRepository = orderRepository;
        this.paymentClient = paymentClient;
        this.stockService = stockService;
    }

    @Override
    @Transactional
    public OrderResponse createOrder(OrderRequest request) {
        // if (주석) { 안의 중괄호는 무시되어야 함
        validate(request);
        for (OrderLine line : request.getLines()) {
            stockService.decrease(line.getProductId(), line.getQuantity());
        }
        Order order = new Order(request);
        if (request.isPrepaid()) {
            paymentClient.pay(order.getId(), "결제 } 문자열");
            order.setStatus("PAID");
        } else {
            order.setStatus("WAIT");
        }
        orderRepository.save(order);
        return new OrderResponse(order);
    }

    private void validate(OrderRequest request) {
        if (request.getLines().isEmpty()) {
            throw new IllegalArgumentException("주문 항목이 없습니다");
        }
    }

    @Override
    public void cancelOrder(Long id) {
        Order order = orderRepository.findById(id).orElseThrow();
        if (order.isPaid())
            paymentClient.refund(id);
        orderRepository.delete(order);
    }

    @Override
    public List<Order> findAll() {
        return orderRepository.findAll();
    }
}
