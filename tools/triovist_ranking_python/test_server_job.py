import hashlib
import unittest
from unittest.mock import patch

from server_job import execute, prepare, Rpc, JobError, ENGINE

CATEGORY, SUBGROUP = 'Категория', 'Подгруппа'
GID = hashlib.sha256((CATEGORY + '\0' + SUBGROUP).encode()).hexdigest()[:32]
SOURCE = '2026-12-17T10:00:00+00:00'


def row(**extra):
    return {'sku': 'sku', 'category': CATEGORY, 'subgroup': SUBGROUP, 'query': 'Конвектор',
            'observed_at': '2026-12-17T09:00:00+00:00', 'run_id': 'daily', 'depth': 60,
            'parser_version': 'one-page', 'rank': 10, 'state': 'observed', **extra}


def snapshot():
    return {'portfolio': [{'sku': 'sku', 'category': CATEGORY, 'subgroup': SUBGROUP}],
            'own': [row(price=100, availability_state='in', card_at='2026-12-17T08:00:00+00:00'),
                    row(run_id='future', observed_at='2026-12-17T11:00:00+00:00'),
                    row(run_id='future-card', price=999, card_at='2026-12-17T09:30:00+00:00'),
                    row(run_id='outside', rank=None, state='outside_depth')],
            'hourly': [row(run_id='hourly', depth=120, parser_version='own_hourly_v1', rank=76,
                           price=999, card_at='2026-12-17T08:00:00+00:00')]}


class ServerTests(unittest.TestCase):
    def test_native_adapter_keeps_depth_and_past_card_provenance(self):
        output = prepare(snapshot(), GID, SOURCE)
        observed = {r['run_id']: r for r in output['observations']}
        self.assertNotIn('future', observed)
        self.assertEqual(observed['daily']['features']['price'], 100)
        self.assertEqual(observed['daily']['features']['availability'], 1)
        self.assertEqual(observed['future-card']['features'], {})
        self.assertEqual(observed['outside']['state'], 'outside_depth')
        self.assertEqual(observed['hourly']['rank'], 76)
        self.assertEqual(observed['hourly']['features'], {})
        self.assertNotEqual(observed['daily']['context'], observed['hourly']['context'])
        with self.assertRaises(JobError):
            prepare(snapshot(), 'wrong-group', SOURCE)

    def test_receipt_requires_complete_batch_and_exact_cutoff(self):
        calls = []
        def fixture(action, payload):
            calls.append(action)
            if action == 'manifest':
                self.assertEqual(payload['engine'], ENGINE)
                return {'run_id': 'fixture', 'source_at': SOURCE, 'total': 1, 'groups': [{'group_id': GID}]}
            if action == 'input':
                return {'source_at': SOURCE, 'snapshot': snapshot()}
            if action == 'publish':
                self.assertEqual(payload['result']['group_id'], GID)
                self.assertEqual(payload['result']['status'], 'insufficient_data')
                return {'status': 'saved'}
            return {'status': 'completed', 'total': 1, 'saved': 1}
        execute(fixture)
        self.assertEqual(calls, ['manifest', 'input', 'publish', 'finish'])
        calls.clear()
        def wrong_finish(action, payload):
            if action == 'finish':
                return {'status': 'partial', 'total': 1, 'saved': 0}
            return fixture(action, payload)
        with self.assertRaises(JobError):
            execute(wrong_finish)

    def test_complete_run_is_resumable_and_no_republication(self):
        def fixture(action, payload):
            if action == 'manifest':
                return {'run_id': 'fixture', 'source_at': SOURCE, 'total': 1, 'groups': []}
            self.assertEqual(action, 'finish')
            return {'status': 'completed', 'total': 1, 'saved': 1}
        execute(fixture)

    def test_nonproject_url_rejected_before_credentials_used(self):
        for url in ('http://a.supabase.co', 'https://a.supabase.co.invalid', 'https://a.supabase.co:444',
                    'https://a.supabase.co@invalid.local', 'https://a.supabase.co/path'):
            with self.assertRaises(JobError):
                Rpc(url, 'fixture-secret')
