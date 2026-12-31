package com.shop.order;

@Service
public class StockService {
    private StockMapper stockMapper;

    public void decrease(Long productId, int quantity) {
        stockMapper.updateQuantity(productId, quantity);
    }

    /** 매일 새벽 재고를 맞춘다. */
    @Scheduled(cron = "0 0 3 * * *")
    public void reconcile() {
        stockMapper.syncAll();
    }
}

@Mapper
interface StockMapper {
    int updateQuantity(Long productId, int quantity);
    void syncAll();
}
