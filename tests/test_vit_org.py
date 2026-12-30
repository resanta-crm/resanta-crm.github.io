import unittest
from pdz_vit_chat import organization_key,h

class OrganizationRouting(unittest.TestCase):
    def test_outlet_envelope(self):
        for addr in ('г Витебск, проспект 1','г Орша, переулок 2'):
            self.assertEqual(organization_key('ТТ, Тест ОДО, Беларусь, '+addr),h('Тест ОДО')[:24])

    def test_no_fuzzy_assignment(self):
        for label in ('ТТ, Тест, Беларусь, адрес','Тест ОДО','ТТ, Тест ОДО, Россия, адрес','ТТ, Тест OДО','ТТ, Тест ОДО, Беларусь,'):
            self.assertIsNone(organization_key(label))

if __name__=='__main__':
    unittest.main()
