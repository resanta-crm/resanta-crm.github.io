"""Regression cases for the existing 21vek comparison worker."""
import json
import os
import unittest

os.environ.setdefault("SUPABASE_URL", "https://test.invalid")
os.environ.setdefault("SUPABASE_KEY", "fixture")

from triovist_21vek_market import (
    compare_market_scope, extract_specs, load_price_scope, market_model_signatures,
    price_range, ranked_own_articles, search_meta, verified_pair, verified_specs,
    apply_own_document, market_timestamp, own_document_for,
    load_own_document_index, load_competitor_document_index,
)
from triovist_21vek_market_profiles import (
    EXCLUDED_BRANDS, PROFILE_KEYS, comparison_rules, competitor_exclusion,
    eligible_product, method_variants,
)


def raw_card(profile, observations):
    html = (
        '<script id="__NEXT_DATA__" type="application/json">'
        + json.dumps({"props": {"pageProps": {"initialState": {"productCard": {
            "fullProductData": [{"name": label, "value": value} for label, value in observations],
        }}}}}, ensure_ascii=False)
        + "</script>"
    )
    rules = comparison_rules(profile, [])
    raw, specs = extract_specs(html, rules)
    return verified_specs({"specs_normalized": specs, "specs_raw": raw}, rules, profile)


class MarketProfilesTest(unittest.TestCase):
    def test_pruner_kit_size_uses_verified_model_and_rejects_mixed_kits(self):
        rules=comparison_rules("battery_pruner",[])
        documents=load_own_document_index()
        baseline={"device_type":"секатор","tool_type":"секатор","power_source":"battery",
                  "voltage_v":20,"max_cut_diameter_mm":30,"battery_capacity_ah":2}
        verified={}
        for sku,count in (("70/13/140",2),("70/13/70",2),("70/13/69",1)):
            document=documents[sku]
            row={"product_name":document["model"],"product_url":"https://www.21vek.by/hedge_trimmers/example.html",
                 "specs_normalized":dict(baseline),"specs_raw":[]}
            apply_own_document(row,rules,"battery_pruner",own_document_for(documents,sku,"battery_pruner",row["product_name"]))
            self.assertEqual(row["specs_normalized"]["battery_count"],count)
            verified[sku]=row["specs_normalized"]
        competitor_document=next(x for x in load_competitor_document_index().values() if "bcp302vbl" in x["product_url"])
        competitor={"product_name":competitor_document["model"],"product_url":competitor_document["product_url"],
                    "specs_normalized":dict(baseline),"specs_raw":[]}
        apply_own_document(competitor,rules,"battery_pruner",competitor_document)
        self.assertEqual(competitor["specs_normalized"]["battery_count"],2)
        self.assertEqual(verified_pair("battery_pruner",verified["70/13/69"],competitor["specs_normalized"],rules,None,None)[0],"no_direct")
        self.assertEqual(verified_pair("battery_pruner",verified["70/13/70"],competitor["specs_normalized"],rules,None,None)[0],"direct")
        unknown=dict(competitor["specs_normalized"]);unknown.pop("battery_count")
        self.assertTrue(verified_pair("battery_pruner",verified["70/13/70"],unknown,rules,None,None)[1])

    def test_equally_matched_pruners_both_appear_as_primary(self):
        profile="battery_pruner"
        specs={"device_type":"секатор","tool_type":"секатор","power_source":"battery",
               "voltage_v":20,"battery_capacity_ah":2,"max_cut_diameter_mm":30,
               "motor_type":"бесщеточный","battery_count":2,"case_present":True}
        own=[{"sku":sku,"specs_normalized":dict(specs,battery_count=count)}
             for sku,count in (("70/13/140",2),("70/13/70",2),("70/13/69",1))]
        competitors=[{"product_key":f"brait-{index}","model":f"Секатор аккумуляторный Brait {index}",
                      "brand":"Brait","product_url":f"https://www.21vek.by/hedge_trimmers/brait{index}.html",
                      "specs_normalized":dict(specs)} for index in (1,2)]
        analyses,_,_=compare_market_scope({"scope_key":"pruner-fixture","profile_key":profile},
            comparison_rules(profile,[]),competitors,own,{row["sku"] for row in own},"2026-12-17T10:00:00Z")
        self.assertEqual({row["our_sku"] for row in analyses if row["is_primary"]},
                         {"70/13/140","70/13/70"})
        self.assertFalse(any(row["our_sku"]=="70/13/69" for row in analyses))

    def test_sprayer_battery_chemistry_and_tank_class(self):
        rules=comparison_rules("sprayer",[])
        document=load_own_document_index()["70/13/163"]
        ours={"product_name":document["model"],"product_url":"https://www.21vek.by/garden_sprayers/example.html",
              "specs_normalized":{"device_type":"опрыскиватель","power_source":"battery","carry_type":"backpack",
                                  "tank_capacity_l":12,"voltage_v":12,"flow_rate_lmin":3.4},"specs_raw":[]}
        apply_own_document(ours,rules,"sprayer",document)
        self.assertEqual(ours["specs_normalized"]["battery_type"],"sla")
        deko={**ours["specs_normalized"],"battery_type":"li ion","tank_capacity_l":14}
        self.assertEqual(verified_pair("sprayer",ours["specs_normalized"],deko,rules,None,None)[0],"no_direct")
        same_tank={**deko,"tank_capacity_l":12}
        self.assertEqual(verified_pair("sprayer",ours["specs_normalized"],same_tank,rules,None,None)[0],"no_direct")
        unknown={**ours["specs_normalized"]};unknown.pop("battery_type")
        self.assertTrue(verified_pair("sprayer",ours["specs_normalized"],unknown,rules,None,None)[1])

    def test_weights_per_subtype_sum_to_one(self):
        self.assertEqual(len(PROFILE_KEYS), 30)
        for profile in PROFILE_KEYS:
            rules = comparison_rules(profile, [])
            for family, variant in method_variants(profile, rules).items():
                with self.subTest(profile=profile, family=family):
                    self.assertAlmostEqual(sum(row["weight"] for row in variant), 1.0)

    def test_postgres_fractional_seconds_in_market_cache(self):
        self.assertEqual(market_timestamp("2026-12-15 14:16:42.04122+00").microsecond,41220)

    def test_stabilizer_range_is_not_a_nominal_value(self):
        profile="voltage_stabilizer"
        rules=comparison_rules(profile, [])
        raw=[{"label":"Тип стабилизации","value":"релейный"},
             {"label":"Индикация","value":"дисплей+светодиодная"},
             {"label":"Номинальное входное напряжение","value":"от 140 до 260 В"}]
        result=verified_specs({"specs_raw":raw},rules,profile)
        self.assertEqual(result["stabilizer_type"],"relay")
        self.assertIs(result["display_present"],True)
        self.assertNotIn("nominal_input_v",result)
        result=verified_specs({"specs_raw":raw+[{"label":"Номинальное напряжение сети","value":"220 В"}]},rules,profile)
        self.assertEqual(result["nominal_input_v"],220)

    def test_generator_sockets_and_ats_are_separate_from_avr(self):
        profile="generator"
        raw=[{"label":"Число фаз","value":"1"},
             {"label":"Количество розеток 230 В","value":"2 х 16 А, 1 х 32 А"},
             {"label":"Система автозапуска (ATS)","value":"нет (опция)"},
             {"label":"Тип стартера","value":"Ручной, Электрический"}]
        result=verified_specs({"specs_raw":raw},comparison_rules(profile,[]),profile)
        self.assertEqual(result["outlet_count"],3)
        self.assertEqual(result["outlet_types"],"230/16+230/32")
        self.assertIs(result["auto_start"],False)
        self.assertIs(result["electric_start"],True)
        self.assertNotIn("avr_present",result)

    def test_mig_wire_has_one_weight_and_never_uses_mma_electrode(self):
        profile="welding_semi_auto"
        rules=comparison_rules(profile,[])
        weights={r["spec_key"]:r["weight"] for r in rules}
        self.assertEqual(weights["max_electrode_diameter_mm"],0)
        self.assertGreater(weights["wire_diameter_mm"],0)
        result=verified_specs({"specs_raw":[{"label":"Тип сварки","value":"MMA, MIG/MAG"},
            {"label":"Диаметр электрода","value":"4 мм"},
            {"label":"Диаметр проволоки","value":"0,8–1 мм"},
            {"label":"Максимальный ток MIG/MAG","value":"200 А"}]},rules,profile)
        self.assertEqual(result["wire_diameter_mm"],1)
        self.assertNotIn("max_electrode_diameter_mm",result)
        self.assertEqual(result["max_welding_current_a"],200)

    def test_manufacturer_document_with_no_retail_card(self):
        profile="log_splitter"
        name="Дровокол электрический Huter X"
        document={"sku":"70/14/1","profile_key":profile,"model":name,"observed_at":"2026-12-17T05:00:00+00:00",
                  "specs_raw":[{"label":"Мощность","value":"2200 Вт","source":"https://huter.ru/products/example"}]}
        row={"sku":"70/14/1","product_name":name,"product_url":None,"current_price":999}
        self.assertIsNone(own_document_for({document["sku"]:document},document["sku"],profile,name+" PRO"))
        apply_own_document(row,comparison_rules(profile,[]),profile,document)
        self.assertEqual(row["specs_normalized"]["motor_power_w"],2200)
        self.assertIsNone(row["product_url"])
        self.assertIsNone(row["current_price"])

    def test_blower_unit_error_requires_model_evidence(self):
        profile="leaf_blower"
        rules=comparison_rules(profile,[])
        row={"product_name":"Воздуходувка бензиновая Huter GB-52S",
             "specs_raw":[{"label":"Расход воздуха","value":"1350 м³/мин"}]}
        self.assertNotIn("airflow_m3h",verified_specs(row,rules,profile))
        row["specs_raw"].append({"label":"Расход воздуха","value":"1350 м³/ч",
                                "source":"https://huter.su/passport.pdf","verified_override":True})
        self.assertEqual(verified_specs(row,rules,profile)["airflow_m3h"],1350)

    def test_motoblock_pto_mismatch_is_not_technical_pair(self):
        profile="agricultural_machine"
        rules=comparison_rules(profile,[])
        own={"agri_machine_type":"motoblock","agri_power_source":"gasoline","pto_present":True,
             "motor_power_w":6000,"cultivation_width_cm":100}
        other=dict(own,pto_present=False)
        grade,incomplete,_,_=verified_pair(profile,own,other,rules,None,None)
        self.assertEqual(grade,"no_direct")
        self.assertFalse(incomplete)

    def test_brands_use_full_identifiers(self):
        for brand, aliases in EXCLUDED_BRANDS.items():
            for alias in aliases:
                with self.subTest(brand=brand, alias=alias):
                    self.assertEqual(competitor_exclusion("generic", {"brand": alias.upper()}), "excluded_brand")
        self.assertIsNone(competitor_exclusion("generic", {"brand": "Acme", "model": "Acme BOSH-900"}))
        self.assertEqual(competitor_exclusion("generic", {
            "product_url": "https://www.21vek.by/hedge_trimmers/pr24320a1_greenworks_10304123.html",
        }), "excluded_brand")
        self.assertEqual(competitor_exclusion("generic", {"brand": "Вихрь"}), "own_brand")

    def test_catalog_type_membership(self):
        self.assertFalse(eligible_product("battery_pruner", {"model": "Секатор-кусторез X"}))
        self.assertFalse(eligible_product("battery_pruner", {
            "model": "Набор садового электроинструмента Brait пила цепная и секатор аккумуляторный",
        }))
        self.assertFalse(eligible_product("earth_auger", {"model": "Шнек для мотобура 200 мм"}))
        self.assertTrue(eligible_product("earth_auger", {"model": "Мотобур Champion AG452A без шнека"}))
        self.assertFalse(eligible_product("sprayer", {"model": "Ручной помповый опрыскиватель 5 л"}))
        self.assertFalse(eligible_product("sprayer", {"model": "Опрыскиватель-пульверизатор 5 л"}))
        self.assertFalse(eligible_product("fecal_pump", {}))
        self.assertTrue(eligible_product("fecal_pump", {"model": "Линейка фекальных насосов X"}))
        self.assertFalse(eligible_product("drainage_pump", {"model": "Дренажно-фекальный насос X"}))
        self.assertFalse(eligible_product("electric_mower", {"model": "Аккумуляторная электрическая газонокосилка X"}))
        self.assertFalse(eligible_product("jigsaw", {"model": "Лобзиковый станок Wortex ESS 1250"}))
        self.assertFalse(eligible_product("jigsaw", {"model": "Набор полотен для лобзика Delta D20001"}))
        self.assertFalse(eligible_product("concrete_mixer", {"model": "Бетономешалка игрушечная Полесье"}))
        self.assertFalse(eligible_product("leaf_blower", {
            "model": "Портативная воздуходувка Kitfort КТ-4317",
            "product_url": "https://www.21vek.by/vacuum/4317_kitfort_9795643.html",
        }))

    def test_impact_drill_neutral_title_needs_card_confirmation(self):
        title = {"model": "Дрель Вихрь ДУ-650 (72/8/1)"}
        self.assertTrue(eligible_product("impact_drill", dict(title, _discovery=True)))
        self.assertFalse(eligible_product("impact_drill", title))
        self.assertTrue(eligible_product("impact_drill", dict(title, specs_normalized={"impact_present": True})))
        self.assertFalse(eligible_product("impact_drill", {
            "model": "Перфоратор-дрель X", "specs_normalized": {"impact_present": True},
        }))

    def test_own_model_does_not_match_another_suffix(self):
        self.assertFalse(
            market_model_signatures("Мотобур GGD-62 HUTER")
            & market_model_signatures("Мотобур GGD-620 HUTER")
        )

    def test_ranked_own_articles_require_exact_brand_and_unique_url(self):
        names = {"68/3/7": "Насос Вихрь СН-60", "68/3/8": "Насос Вихрь СН-60В"}
        correct = {"model": "Насос Вихрь СН-60В (68/3/8)", "brand": "Вихрь",
                   "product_url": "https://www.21vek.by/household_pumps/60b_vihr.html"}
        wrong_brand = {"model": "Насос Ресанта с обозначением 68/3/7", "brand": "Ресанта",
                       "product_url": "https://www.21vek.by/household_pumps/sn60_resanta.html"}
        self.assertEqual(ranked_own_articles([correct, wrong_brand], names, set(names)), {"68/3/8": correct})
        duplicate = dict(correct, product_url="https://www.21vek.by/household_pumps/60b_vihr_alt.html")
        self.assertEqual(ranked_own_articles([correct, duplicate], names, set(names)), {})

    def test_public_search_root_fields_and_zero_sale_price(self):
        active = {"id": 11, "producerName": "Вихрь", "price": "120.00", "salePrice": "99.99",
                  "status": "in", "reviewCount": 12, "rating": "4.5"}
        self.assertEqual(search_meta(active), {
            "brand": "Вихрь", "price": 99.99, "rating": 4.5, "review_count": 12,
            "in_stock": True, "external_id": "11",
        })
        self.assertEqual(search_meta(dict(active, salePrice="0.00"))["price"], 120.0)
        self.assertIsNone(search_meta(dict(active, salePrice="0.00", price="0.00", packPrice="120.00"))["price"])
        self.assertIs(search_meta(dict(active, status="out"))["in_stock"], False)

    def test_card_does_not_read_sibling_variant_attributes(self):
        rules = comparison_rules("jigsaw", [])
        card = {
            "attributes": [{"name": "Мощность", "value": "850 Вт"}],
            "models": [{"modificators": [{"name": "Мощность", "value": "600 Вт"}]}],
        }
        html = ('<script id="__NEXT_DATA__" type="application/json">' + json.dumps(
            {"props": {"pageProps": {"initialState": {"productCard": {"fullProductData": card}}}}}
        ) + "</script>")
        raw, specs = extract_specs(html, rules)
        self.assertEqual(specs["input_power_w"], 850)
        self.assertEqual({row["value"] for row in raw if row["key"] == "input_power_w"}, {"850 Вт"})

    def test_pack_count_from_actual_listing_label(self):
        specs = raw_card("cordless_screwdriver", [
            ("Аккумулятор в комплекте", "да (2 шт.)"), ("Крутящий момент", "50 Н·м"),
            ("Ёмкость аккумулятора", "4 мА·ч"),
        ])
        self.assertEqual(specs["battery_count"], 2)
        self.assertNotIn("battery_capacity_ah", specs)

    def test_optional_jigsaw_evidence_never_inflates_score_or_erases_conditional(self):
        profile = "jigsaw"
        scope = {"scope_key": "test", "profile_key": profile, "collection_complete": True}
        rules = comparison_rules(profile, [])
        facts = {"device_type": "лобзик", "power_source": "mains", "input_power_w": 800,
                 "cut_depth_wood_mm": 80, "strokes_per_min": 2500}
        analyses, gaps, audit = compare_market_scope(scope, rules, [
            {"product_key": "competitor", "model": "Лобзик сетевой", "brand": "Demo", "specs_normalized": facts}
        ], [{"sku": "72/9/1", "product_name": "Лобзик сетевой Вихрь", "specs_normalized": facts}],
            {"72/9/1"}, "2026-12-16T14:00:00+00:00")
        self.assertEqual(gaps, [])
        self.assertEqual([(r["similarity_score"], r["analog_grade"], r["data_incomplete"]) for r in analyses],
                         [(59.0, "conditional", False)])

    def test_legacy_fields_do_not_reintroduce_removed_critical_gates(self):
        rules = comparison_rules("borehole_pump", [
            {"spec_key": "max_pumping_depth_m", "weight": .1, "critical": True, "aliases": ["Глубина откачки"]},
            {"spec_key": "legacy_value", "weight": .1, "critical": True, "aliases": []},
        ])
        by_key = {r["spec_key"]: r for r in rules}
        self.assertIs(by_key["max_pumping_depth_m"]["critical"], False)
        self.assertIs(by_key["legacy_value"]["critical"], False)
        self.assertIs(by_key["operating_principle"]["critical"], True)

    def test_confirmed_voltage_classes_and_demolition_only_tool(self):
        profile = "cordless_screwdriver"
        rules = comparison_rules(profile, [])
        facts = {"device_type": "шуруповерт", "battery_count": 2, "max_torque_nm": 40,
                 "battery_voltage_v": 18}
        self.assertNotEqual(verified_pair(profile, facts, dict(facts, battery_voltage_v=20), rules, 110, 113)[0], "no_direct")
        self.assertEqual(verified_pair(profile, facts, dict(facts, battery_voltage_v=12), rules, 110, 113)[0], "no_direct")
        self.assertFalse(eligible_product("rotary_hammer", {
            "model": "Перфоратор DWT HP13-06 M BMC", "specs_normalized": {"operating_modes": "долбление"},
        }))
        self.assertTrue(eligible_product("rotary_hammer", {
            "model": "Перфоратор BULL BH 4002", "specs_normalized": {"operating_modes": "долбление, сверление с ударом"},
        }))

    def test_price_relative_to_our_sku(self):
        self.assertTrue(price_range(100, 85))
        self.assertTrue(price_range(100, 115))
        self.assertFalse(price_range(100, 115.01))
        self.assertFalse(price_range(100, 84.99))
        self.assertIsNone(price_range(0, 100))

    def test_generator_comparison_checks_both_powers_and_socket_class(self):
        profile = "generator"
        rules = comparison_rules(profile, [])
        own = dict(generator_type="synchronous", generator_fuel="gasoline", generator_voltage_class="1p",
                   outlet_types="230/16", rated_power_w=2500, peak_power_w=2800)
        self.assertEqual(verified_pair(profile, own, dict(own, rated_power_w=2700, peak_power_w=3000), rules, None, None)[0], "direct")
        for changed in (dict(rated_power_w=2701), dict(peak_power_w=3001), dict(outlet_types="230/32")):
            self.assertEqual(verified_pair(profile, own, dict(own, **changed), rules, None, None)[0], "no_direct")

    def test_generator_21vek_socket_and_phase_fields(self):
        specs = raw_card("generator", [
            ("Номинальная мощность", "2.5 кВт"), ("Максимальная мощность", "2.8 кВт"),
            ("Число фаз", "1 фаза"), ("Количество розеток 230 В", "1 х 16 А"),
        ])
        self.assertEqual(specs["rated_power_w"], 2500)
        self.assertEqual(specs["peak_power_w"], 2800)
        self.assertEqual(specs["generator_voltage_class"], "1p")
        self.assertEqual((specs["outlet_types"], specs["outlet_count"]), ("230/16", 1))

    def test_trimmer_conflicting_power_keeps_raw_facts_and_uses_same_head(self):
        observations = [
            ("Мощность двигателя", "3 л.с."), ("Мощность двигателя", "2500 Вт"),
            ("Максимальная ширина среза", "46 см (леска), 25.5 см (диск)"),
        ]
        specs = raw_card("gas_trimmer", observations)
        self.assertTrue(specs["_confirmed_power_conflict"])
        self.assertNotIn("motor_power_w", specs)
        self.assertEqual(specs["cutting_width_mm"], 460)

    def test_electric_trimmer_exact_watts_and_line_width(self):
        specs = raw_card("electric_trimmer", [
            ("Мощность двигателя", "1.4 л.с."), ("Мощность двигателя", "1000 Вт"),
            ("Максимальная ширина среза", "35 см"), ("Скорость вращения", "8000 об/мин"),
        ])
        self.assertEqual((specs["motor_power_w"], specs["cutting_width_mm"]), (1000, 350))

    def test_electric_quantities_are_not_interchangeable(self):
        washer = raw_card("pressure_washer", [
            ("Минимальное давление", "130 бар (рабочее)"), ("Максимальное давление", "19.5 МПа"),
            ("Производительность", "420 л/час"), ("Забор воды", "водопровод, бочка"),
        ])
        self.assertNotIn("minimum_pressure_bar", washer)
        self.assertEqual(washer["maximum_pressure_bar"], 195)
        self.assertEqual(washer["flow_rate_lmin"], 7)
        self.assertTrue(washer["water_intake"])
        stabilizer = raw_card("voltage_stabilizer", [
            ("Номинальное входное напряжение", "от 105 до 280 В"), ("Эффективная мощность", "1000 ВА"),
        ])
        self.assertNotIn("nominal_input_v", stabilizer)
        self.assertNotIn("active_power_w", stabilizer)

    def test_critical_construction_mismatch(self):
        for profile, spec_key, a, b in (
            ("gas_mower", "self_propelled", True, False),
            ("sprayer", "tank_capacity_l", 5, 10),
            ("borehole_pump", "operating_principle", "центробежный", "винтовой"),
            ("cordless_screwdriver", "battery_count", 0, 2),
        ):
            with self.subTest(profile=profile):
                status = verified_pair(profile, {spec_key: a}, {spec_key: b}, comparison_rules(profile, []), 100, 100)
                self.assertEqual(status[0], "no_direct")

    def test_mig_max_current_never_uses_mma_value(self):
        profile = "welding_semi_auto"
        row = {"specs_raw": [
            {"key": "max_welding_current_a", "label": "Максимальный ток MMA", "value": "250 А"},
            {"key": "max_welding_current_a", "label": "Максимальный ток MIG/MAG", "value": "160 А"},
            {"key": "max_electrode_diameter_mm", "label": "Макс. диаметр электрода MMA", "value": "5 мм"},
        ], "specs_normalized": {"welding_processes": "mma+mig_mag"}}
        specs = verified_specs(row, comparison_rules(profile, []), profile)
        self.assertEqual(specs["max_welding_current_a"], 160)
        self.assertNotIn("max_electrode_diameter_mm", specs)

    def test_our_sku_retains_alternative_outside_competitor_top_three(self):
        profile = "generator"
        scope = {"profile_key": profile, "scope_key": "generator-fixture"}
        spec = dict(generator_type="synchronous", generator_fuel="gasoline", generator_voltage_class="1p",
                    rated_power_w=2500, peak_power_w=2800, outlet_count=1, outlet_types="230/16",
                    avr_present=True, electric_start=False, auto_start=False)
        row = {"product_key": "one", "model": "Бензиновый генератор Acme X20", "specs_normalized": spec}
        skus = {str(n) for n in range(5)}
        own = [{"sku": sku, "specs_normalized": spec} for sku in skus]
        comparisons, gaps, audit = compare_market_scope(scope, comparison_rules(profile, []), [row], own, skus, "2026-12-16T12:00:00Z")
        self.assertEqual({pair["our_sku"] for pair in comparisons}, skus)
        self.assertEqual(sum(pair["is_primary"] for pair in comparisons), 1)
        self.assertEqual(audit["own_with_eligible_pair"], 5)
        self.assertEqual(gaps, [])

    def test_price_miss_never_becomes_technical_gap(self):
        profile = "cordless_screwdriver"
        scope = {"profile_key": profile, "scope_key": "screwdriver-fixture"}
        specs = dict(device_type="шуруповерт", battery_count=1, max_torque_nm=40, battery_capacity_ah=2,
                     motor_type="бесщеточный", impact_present=False, case_present=True)
        for amount, own_url, field in ((116, "https://www.21vek.by/our.html", "price_outside"),
                                       (None, "https://www.21vek.by/our.html", "price_unconfirmed"),
                                       (100, None, "price_unconfirmed")):
            row = {"product_key": "one", "model": "Шуруповерт аккумуляторный Acme X20", "current_price": amount,
                   "specs_normalized": specs}
            own = [{"sku": "ours", "product_url": own_url, "current_price": 100, "specs_normalized": specs}]
            comparisons, gaps, audit = compare_market_scope(scope, comparison_rules(profile, []), [row], own,
                                                             {"ours"}, "2026-12-16T12:00:00Z")
            self.assertEqual(comparisons, [])
            self.assertEqual(gaps, [])
            self.assertEqual(audit[field], 1)

    def test_catalog_includes_new_profiles_and_excludes_accessory_headers(self):
        rows = [
            dict(sku="64/1/1", product="Электрогенератор Huter HT950A", category="ЭЛЕКТРОСТАНЦИИ"),
            dict(sku="64/1/20", product="АВР для бензогенератора DY5000LX/DY6500LX", category="ЭЛЕКТРОСТАНЦИИ"),
            dict(sku="61/4/35", product="Плакат генератор Huter", category="ЭЛЕКТРОУСТАНОВОЧНЫЕ ИЗДЕЛИЯ"),
            dict(sku="70/8/1", product="Мойка Huter W165", category="Садовая техника", subgroup="Мойки высокого давления"),
            dict(sku="70/1/1", product="Электрический триммер X Huter", category="Садовая техника", subgroup="Электрические триммеры"),
            dict(sku="70/1/2", product="Аккумуляторный триммер Y Huter", category="Садовая техника", subgroup="Электрические триммеры"),
        ]
        scopes, matrix, _ = load_price_scope(rows)
        selected = {scope["profile_key"]: matrix[scope["scope_key"]] for scope in scopes}
        self.assertFalse(eligible_product("generator", {"model": rows[1]["product"]}))
        self.assertEqual(selected, {"generator": {"64/1/1", "64/1/20"}, "pressure_washer": {"70/8/1"},
                                    "electric_trimmer": {"70/1/1"}})


if __name__ == "__main__":
    unittest.main()
