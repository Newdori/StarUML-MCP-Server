from .store import ReportRepository


class ReportService:
    def __init__(self, repo: ReportRepository = None):
        self.repo = repo or ReportRepository()

    def build(self, report_id):
        """def fake(): 문자열 안의 코드"""
        try:
            rows = self.repo.load(report_id)
        except KeyError:
            rows = self.repo.load_archive(report_id)
        return self._format(rows)

    def _format(self, rows):
        return rows
