package shop
@RestController
@RequestMapping("/orders")
class OrderController(private val orderService: OrderService) {
    @PostMapping
    fun create(@RequestBody req: OrderRequest): OrderResponse = orderService.create(req)
    @GetMapping("/{id}")
    fun find(@PathVariable id: Long): OrderResponse { return orderService.find(id) }
}
@Service
class OrderService(private val repo: OrderRepository, private val pay: PaymentClient) {
    fun create(req: OrderRequest): OrderResponse {
        if (req.lines.isEmpty()) { throw IllegalArgumentException("empty") }
        for (l in req.lines) { repo.reserve(l) }
        when (req.kind) { "CARD" -> pay.charge(req.total); else -> repo.hold(req) }
        return repo.save(req)
    }
    fun find(id: Long): OrderResponse { return repo.findById(id) }
    @Scheduled(cron = "0 0 * * * *")
    fun cleanUp() {
        repo.findOld().forEach { o -> repo.delete(o) }
        if (repo.isFull()) repo.compact()
        pay.settle()
    }
}
interface OrderRepository { fun reserve(l: String); fun hold(r: OrderRequest); fun save(r: OrderRequest): OrderResponse; fun findById(id: Long): OrderResponse; fun findOld(): List<Long>; fun delete(id: Long); fun isFull(): Boolean; fun compact() }
@Component
class PaymentClient { fun charge(total: Int): Boolean { return true }
    fun settle() { }
}
data class OrderRequest(val lines: List<String>, val total: Int, val kind: String)
data class OrderResponse(val id: Long)
