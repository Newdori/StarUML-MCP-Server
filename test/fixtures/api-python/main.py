from fastapi import APIRouter
from services.report import ReportService
from services import mailer

router = APIRouter(prefix="/reports")
service = ReportService()


@router.post(
    "/{report_id}/send",
)
async def send_report(report_id: int, to: str) -> dict:
    """보고서를 메일로 보낸다."""
    report = service.build(report_id)
    if report.empty:
        return {"ok": False}
    else:
        for addr in to.split(","):
            mailer.send_mail(addr, report)
    return {"ok": True}


if __name__ == "__main__":
    service.build(1)
