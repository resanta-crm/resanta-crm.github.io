import unittest
from pdz_vit_chat import validate_preview


class VitebskReminderBudget(unittest.TestCase):
    def test_manager_and_director_volume_does_not_block_branch(self):
        for managers, pairs in ((5, 5), (6, 6), (0, 8), (20, 12), (100, 100)):
            validate_preview(dict(managers=managers, pairs=pairs, posted=0))

    def test_never_allow_side_effects_in_preview(self):
        with self.assertRaises(RuntimeError):
            validate_preview(dict(managers=1, pairs=0, posted=1))

    def test_missing_preview_confirmation_blocks_live_execution(self):
        with self.assertRaises(KeyError):
            validate_preview(dict(managers=1, pairs=0))
