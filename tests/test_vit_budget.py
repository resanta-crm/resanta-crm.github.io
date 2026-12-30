import unittest
from pdz_vit_chat import validate_preview


class VitebskReminderBudget(unittest.TestCase):
    def test_manager_load_does_not_block_branch(self):
        for count in (5, 6, 12, 20, 100):
            validate_preview(dict(managers=count, pairs=2, posted=0))

    def test_escalation_limit_and_preview_safety(self):
        with self.assertRaises(RuntimeError):
            validate_preview(dict(managers=0, pairs=8, posted=0))
        with self.assertRaises(RuntimeError):
            validate_preview(dict(managers=1, pairs=0, posted=1))
