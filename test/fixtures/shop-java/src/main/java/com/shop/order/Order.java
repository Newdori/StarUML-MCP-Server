package com.shop.order;

@Entity
public class Order extends BaseEntity {
    private Long id;
    private String status;
    private List<OrderLine> lines;

    public Order(OrderRequest request) { this.lines = request.getLines(); }

    public Long getId() { return id; }
    public void setStatus(String status) { this.status = status; }
    public boolean isPaid() { return "PAID".equals(status); }
}

class OrderLine {
    private Long productId;
    private int quantity;
    public Long getProductId() { return productId; }
    public int getQuantity() { return quantity; }
}
