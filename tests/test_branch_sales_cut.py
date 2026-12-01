import io
import unittest
from datetime import datetime

from openpyxl import Workbook

from branch_sales_cut import parse_vitebsk_cut


def report(scope='Подразделение В группе из списка "Витебск"', extra_filter=None):
    book = Workbook()
    sheet = book.active
    for row in [
        ["Валовая прибыль предприятия (BYN)"],
        ["Параметры:", None, "Период: 01.12.2026 - 31.12.2026"],
        [None, None, "Данные продаж: В валюте регл. учета с НДС"],
        ["Отбор:", None, scope],
        [None, None, extra_filter],
        ["Контрагент", "Декабрь 2026 г.", None, "Руднев Александр Александрович", None,
         "Александренко Александр Викторович", None, "Азаров Кирилл Владимирович", None],
        ["Номенклатура", "Количество", "Выручка", "Количество", "Выручка",
         "Количество", "Выручка", "Количество", "Выручка"],
        ["Триовист ООО", 2, 200, None, None, 2, 200],
        ["ИМВБРБ ООО ", 3, 300, None, None, None, None, 3, 300],
        ["Итого", 9, 900, 4, 400, 2, 200, 3, 300],
    ]:
        sheet.append(row)
    stream = io.BytesIO()
    book.save(stream)
    return stream.getvalue()


class VitebskSalesCutTest(unittest.TestCase):
    sent = datetime.fromisoformat("2026-12-01T22:30:00+00:00")

    def test_reads_branch_total_and_both_channels_from_original_report(self):
        cut = parse_vitebsk_cut(report(), self.sent)
        self.assertEqual(cut["p_day"], "2026-12-02")
        self.assertEqual(cut["p_total"], "900.00")
        self.assertEqual(cut["p_field"], "400.00")
        self.assertEqual(cut["p_triovist"], "200.00")
        self.assertEqual(cut["p_imvbrb"], "300.00")

    def test_rejects_another_branch_and_additional_filters(self):
        self.assertIsNone(parse_vitebsk_cut(report('Подразделение В группе из списка "Могилев"'), self.sent))
        self.assertIsNone(parse_vitebsk_cut(report(extra_filter="Контрагент Равно Триовист ООО"), self.sent))
