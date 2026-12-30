"""Category definitions and shared eligibility rules for «Конкуренты 21vek»."""
from __future__ import annotations

import math
import re
import unicodedata
from urllib.parse import unquote, urlsplit

OWN_BRANDS = {
    "resanta": ("resanta", "ресанта"),
    "huter": ("huter", "хутер", "хютер", "хутэр"),
    "vikhr": ("vikhr", "vihr", "vihр", "вихрь", "вихр"),
    "eurolux": ("eurolux", "еуролюкс", "евролюкс"),
}
EXCLUDED_BRANDS = {
    "bosch": ("bosch", "bosh", "бош", "босх"),
    "makita": ("makita", "макита"),
    "stihl": ("stihl", "shtil", "штиль"),
    "holzfforma": ("holzfforma", "holzforma", "хольцформа", "холзформа"),
    "husqvarna": ("husqvarna", "хускварна", "гусqварна", "хусqварна"),
    "karcher": ("kärcher", "karcher", "kaercher", "керхер", "кёрхер", "кархер"),
    "senix": ("senix", "сеникс"),
    "efco": ("efco", "эфко", "ефко"),
    "greenworks": ("greenworks", "green works", "гринворкс", "грин воркс"),
}


def words(value):
    text = unicodedata.normalize("NFKC", str(value or "")).casefold().replace("ё", "е")
    return " ".join(re.findall(r"[^\W_]+", text, re.UNICODE))


def brand_id(value):
    text = unicodedata.normalize("NFKD", words(value))
    return "".join(char for char in text if char.isalnum())


BRAND_ALIASES = {
    brand_id(alias): key
    for key, aliases in (OWN_BRANDS | EXCLUDED_BRANDS).items()
    for alias in aliases
}


def product_brand(row):
    """Match complete brand identifiers, never arbitrary substrings of a model."""
    structured = [brand_id(row.get(key)) for key in ("brand", "brand_id", "brand_slug", "producer")]
    if any(structured):
        return next((BRAND_ALIASES[key] for key in structured if key in BRAND_ALIASES), None)
    title = words(row.get("model") or row.get("product_name"))
    path = unquote(urlsplit(str(row.get("product_url") or "")).path)
    filename = path.rstrip("/").split("/")[-1].removesuffix(".html")
    retailer_brand = filename.rsplit("_", 2)
    if len(retailer_brand) == 3 and retailer_brand[-1].isdigit():
        canonical = BRAND_ALIASES.get(brand_id(retailer_brand[-2]))
        if canonical:
            return canonical
    if len(retailer_brand) == 2:
        canonical = BRAND_ALIASES.get(brand_id(retailer_brand[-1]))
        if canonical:
            return canonical
    slug = words(filename)
    for key, aliases in (OWN_BRANDS | EXCLUDED_BRANDS).items():
        for alias in aliases:
            alias = words(alias)
            if slug == alias or slug.startswith(alias + " "):
                return key
            if key in OWN_BRANDS and (title.startswith(alias + " ") or title.endswith(" " + alias)):
                return key
    return None


PROFILE_SCOPES = {
    "generator": ("Генераторы", "генератор", "Силовая техника"),
    "voltage_stabilizer": ("Стабилизаторы", "стабилизатор напряжения", "Электротехника"),
    "gas_trimmer": ("Бензиновые триммеры", "бензиновый триммер", "Садовая техника"),
    "gas_mower": ("Бензиновые газонокосилки", "бензиновая газонокосилка", "Садовая техника"),
    "electric_mower": ("Электрические газонокосилки", "электрическая газонокосилка", "Садовая техника"),
    "log_splitter": ("Дровоколы", "дровокол", "Садовая техника"),
    "pressure_washer": ("Мойки высокого давления", "мойка высокого давления", "Садовая техника"),
    "motor_pump": ("Мотопомпы", "мотопомпа", "Садовая техника"),
    "scarifier": ("Скарификаторы", "скарификатор", "Садовая техника"),
    "electric_trimmer": ("Электрические триммеры", "электрический триммер", "Садовая техника"),
}

# Each field defines its weight, preferred unit, and the difference for full
# credit. A fractional tolerance is relative, a tolerance of at least one uses
# the published unit. A zero tolerance expresses a discrete choice.
def field(label, weight, unit=None, tolerance=0, *aliases, direction="neutral", required=False):
    return {
        "label": label, "weight": weight / 100, "unit": unit, "tolerance": tolerance,
        "direction": direction, "critical": required, "aliases": [label, *aliases],
    }


def category(label, weight, *aliases, required=False):
    return field(label, weight, None, 0, *aliases, direction="categorical", required=required)


def flag(label, weight, *aliases, required=False):
    return field(label, weight, None, 0, *aliases, direction="boolean", required=required)


def power(label, weight, *aliases, required=False):
    return field(label, weight, "Вт", .10, *aliases, required=required)


def number(label, weight, unit, tolerance, *aliases, required=False):
    return field(label, weight, unit, tolerance, *aliases, required=required)


MOWER_FIELDS = {
    "mowing_width_mm": number("Ширина скоса", 24, "мм", 20, "Ширина скашивания", "Максимальная ширина скашивания", "Ширина захвата", required=True),
    "mowing_height_mm": number("Макс. высота скашивания", 14, "мм", 5, "Максимальная высота скашивания", "Максимальная высота среза"),
    "grass_box_material": category("Материал травосборника", 7, "Тип травосборника"),
    "grass_box_l": number("Объём травосборника", 13, "л", 5, "Ёмкость травосборника", "Объем мешка для травы"),
}
TRIMMER_FIELDS = {
    "motor_power_w": power("Мощность двигателя", 30, "Номинальная мощность двигателя", "Мощность", required=True),
    "handle_type": category("Тип ручки", 10, "Форма рукоятки", "Тип рукоятки"),
    "cutting_width_mm": number("Максимальная ширина скоса", 22, "мм", 25, "Ширина скашивания", "Ширина среза", "Максимальная ширина среза", required=True),
    "motor_position": category("Расположение двигателя", 8, "Положение двигателя"),
    "max_rpm": number("Скорость вращения", 10, "об/мин", .10, "Максимальная частота вращения", "Обороты двигателя"),
}

PROFILE_FIELDS = {
    "generator": {
        "generator_type": category("Тип генератора", 14, "Конструкция генератора", "Тип альтернатора", required=True),
        "generator_fuel": category("Тип топлива", 10, "Топливо", "Вид топлива", required=True),
        "generator_voltage_class": category("Электрический класс", 0, "Количество фаз", "Число фаз", "Фазность", "Выходное напряжение", "Выходное переменное напряжение", "Номинальное напряжение", "Номинальное выходное напряжение", "Тип выходной сети", required=True),
        "rated_power_w": number("Номинальная мощность", 23, "Вт", 200, "Номинальная активная мощность", "Номинальная выходная мощность", "Номинальная мощность в режиме 220В-230В", required=True),
        "peak_power_w": number("Максимальная мощность", 18, "Вт", 200, "Максимальная активная мощность", "Пиковая мощность", "Максимальная мощность в режиме 220В-230В", required=True),
        "outlet_count": number("Количество розеток", 7, "шт", 0, "Количество выходных розеток"),
        "outlet_types": category("Тип розеток", 14, "Розетки", "Выходы 230 В / 400 В", "Виды розеток", "Количество розеток 230 В", "Количество розеток 400 В", required=True),
        "electric_start": flag("Электростартер", 5, "Наличие электростартера", "Электрический запуск", "Запуск", "Тип стартера"),
        "avr_present": flag("AVR", 5, "Наличие AVR", "Автоматическая регулировка напряжения", "Автоматический регулятор напряжения", "Регулятор напряжения AVR"),
        "auto_start": flag("Автозапуск", 4, "Наличие автозапуска", "Автоматический запуск", "Система автозапуска (ATS)", "ATS"),
    },
    "voltage_stabilizer": {
        "stabilizer_type": category("Тип стабилизатора", 20, "Метод стабилизации", "Принцип работы стабилизатора", "Тип стабилизации", required=True),
        "outlet_count": number("Количество розеток", 8, "шт", 0, "Число розеток", "Общее кол-во розеток"),
        "wall_mount": flag("Настенное крепление", 8, "Возможность настенного монтажа", "Крепление на стену"),
        "nominal_input_v": number("Номинальное входное напряжение", 14, "В", 10, "Номинальное напряжение на входе", "Номинальное напряжение сети", "Тип напряжения", required=True),
        "display_present": flag("Дисплей", 6, "Наличие дисплея", "Индикация"),
        "active_power_w": power("Эффективная мощность", 30, "Активная мощность", "Номинальная активная мощность", "Мощность", required=True),
        "load_current_a": number("Максимальный ток нагрузки", 14, "А", .10, "Максимальный ток"),
    },
    "gas_trimmer": {
        "motor_power_w": power("Мощность двигателя", 22, "Мощность", "Мощность двигателя в л.с.", "Номинальная мощность двигателя", "Мощность топливного двигателя", required=True),
        "max_rpm": number("Скорость вращения", 8, "об/мин", .10, "Количество оборотов", "Обороты двигателя"),
        "handle_type": category("Тип ручки", 8, "Форма рукоятки", "Тип рукоятки"),
        "engine_type": category("Тип двигателя", 10, "Тип ДВС", "Тип бензинового двигателя", required=True),
        "engine_cc": number("Объём двигателя", 16, "см³", 3, "Рабочий объём двигателя", required=True),
        "cutting_width_mm": number("Максимальная ширина среза", 14, "мм", 25, "Ширина скашивания", "Ширина среза ножом"),
        "anti_vibration": flag("Антивибрационная система", 7, "Наличие антивибрационной системы"),
        "shaft_type": category("Тип штанги", 10, "Конструкция штанги", "Штанга"),
        "motor_position": category("Расположение двигателя", 5, "Положение двигателя"),
    },
    "gas_mower": {
        **MOWER_FIELDS,
        "mowing_width_mm": {**MOWER_FIELDS["mowing_width_mm"], "weight": .17},
        "mowing_height_mm": {**MOWER_FIELDS["mowing_height_mm"], "weight": .07},
        "grass_box_material": {**MOWER_FIELDS["grass_box_material"], "weight": .04},
        "grass_box_l": {**MOWER_FIELDS["grass_box_l"], "weight": .06},
        "engine_type": category("Тип двигателя", 6, "Тип ДВС", "Двигатель", "Количество тактов двигателя"),
        "engine_cc": number("Объём двигателя", 9, "см³", 10, "Рабочий объём двигателя"),
        "self_propelled": flag("Самоходность", 15, "Самоходная", "Самоходная газонокосилка", required=True),
        "mulching_present": flag("Мульчирование", 7, "Функция мульчирования"),
        "motor_power_w": power("Мощность двигателя", 12, "Мощность", "Мощность двигателя в л.с.", "Номинальная мощность двигателя", "Мощность топливного двигателя", required=True),
        "wash_connector": flag("Штуцер для водного шланга", 3, "Штуцер для промывки деки"),
        "body_material": category("Материал корпуса", 5, "Материал деки"),
        "side_discharge": flag("Боковой выброс", 5, "Наличие бокового выброса"),
        "fuel_tank_l": number("Ёмкость топливного бака", 4, "л", .15, "Объём топливного бака"),
    },
    "electric_mower": {
        **MOWER_FIELDS,
        "motor_power_w": power("Мощность", 42, "Мощность двигателя", "Номинальная мощность двигателя", "Мощность электродвигателя", required=True),
    },
    "log_splitter": {
        "motor_power_w": power("Мощность двигателя", 25, "Мощность", "Мощность электродвигателя", required=True),
        "log_length_mm": number("Максимальная длина чурки", 24, "мм", 30, "Максимальная длина полена", required=True),
        "split_force_t": number("Максимальное усилие колки", 43, "т", .10, "Усилие раскалывания", "Сила раскалывания", "Максимальное усилие", required=True),
        "legs_present": flag("Наличие ножек", 8, "Ножки", "Подставка на ножках"),
    },
    "pressure_washer": {
        "flow_rate_lmin": number("Производительность", 16, "л/мин", .10, "Максимальная производительность", "Расход воды", required=True),
        "peak_power_w": power("Максимальная мощность", 14, "Мощность", "Потребляемая мощность"),
        "reel_type": category("Функциональность барабана", 8, "Тип барабана", "Активный / неактивный барабан"),
        "reel_present": flag("Наличие барабана", 6, "Барабан для шланга", "Катушка для шланга"),
        "hose_length_m": number("Длина шланга", 9, "м", 1, "Длина шланга высокого давления"),
        "washer_class": category("Класс мойки", 10, "Класс", required=True),
        "minimum_pressure_bar": number("Минимальное давление", 7, "бар", 5, "Мин. давление"),
        "maximum_pressure_bar": number("Максимальное давление", 21, "бар", 10, "Макс. давление", required=True),
        "water_intake": flag("Забор воды", 9, "Забор воды из ёмкости", "Возможность забора воды"),
    },
    "motor_pump": {
        "max_head_m": number("Максимальный напор", 22, "м", 2, "Высота подъёма", required=True),
        "water_type": category("Тип воды", 18, "Качество воды", "Перекачиваемая жидкость", required=True),
        "motor_power_w": power("Мощность", 14, "Мощность двигателя"),
        "max_suction_depth_m": number("Глубина откачки", 12, "м", 1, "Максимальная глубина всасывания", "Глубина забора воды"),
        "flow_rate_lmin": number("Пропускная способность", 25, "л/мин", .10, "Производительность", required=True),
        "filter_particle_mm": number("Размер фильтруемых частиц", 9, "мм", 2, "Максимальный размер частиц"),
    },
    "scarifier": {
        "treatment_width_mm": number("Максимальная ширина обработки", 17, "мм", 20, "Ширина обработки", required=True),
        "treatment_height_mm": number("Максимальная высота обработки", 8, "мм", 2, "Высота обработки"),
        "engine_type": category("Тип двигателя", 12, "Тип питания", required=True),
        "grass_box_l": number("Ёмкость мусоросборника", 10, "л", 5, "Объём мусоросборника"),
        "motor_power_w": power("Мощность двигателя", 14, "Мощность", "Мощность электродвигателя", required=True),
        "treatment_depth_mm": number("Глубина обработки", 16, "мм", 2, "Максимальная глубина обработки"),
        "height_adjustment": flag("Регулировка высоты обработки", 8, "Регулировка высоты"),
        "blade_rpm": number("Скорость вращения ножа", 8, "об/мин", .10, "Скорость вращения ножей"),
        "blade_count": number("Количество ножей", 7, "шт", 2, "Число ножей"),
    },
    "electric_trimmer": {
        **TRIMMER_FIELDS,
        "soft_start_present": flag("Плавный пуск", 7, "Наличие плавного пуска"),
        "line_diameter_mm": number("Диаметр лески", 7, "мм", .15, "Толщина лески"),
        "line_feed": category("Тип подачи лески", 6, "Подача лески"),
    },
    "impact_drill": {
        "input_power_w": power("Мощность", 35, required=True),
        "speed_count": number("Количество скоростей", 15, "шт", 0),
        "max_rpm": number("Максимальное число оборотов", 25, "об/мин", .10),
        "impact_present": flag("Наличие удара", 25, required=True),
    },
    "cordless_screwdriver": {
        "battery_capacity_ah": number("Ёмкость АКБ", 25, "А·ч", .15),
        "motor_type": category("Тип двигателя", 12, "Щеточный/бесщеточный"),
        "max_torque_nm": number("Крутящий момент", 35, "Н·м", .10, required=True),
        "impact_present": flag("Наличие удара", 10),
        "battery_count": number("Количество АКБ в комплекте", 10, "шт", 0, "Количество аккумуляторов", required=True),
        "case_present": flag("Наличие кейса", 8),
    },
    "paint_sprayer": {
        "input_power_w": power("Мощность", 28, required=True),
        "tank_position": category("Расположение бачка", 17),
        "pressure_bar": number("Давление", 27, "бар", .10, required=True),
        "nozzle_count": number("Количество насадок", 12, "шт", 0, "Количество сопел", "Число насадок"),
        "max_viscosity_sec": number("Максимальная вязкость", 16, "DIN·с", .15, "Макс. вязкость", "Вязкость по DIN"),
    },
    "jigsaw": {
        "input_power_w": power("Мощность", 17),
        "cut_depth_wood_mm": number("Глубина пропила в древесине", 26, "мм", 5, "Максимальная глубина пропила в дереве", required=True),
        "strokes_per_min": number("Количество ходов в минуту", 16, "ход/мин", .10),
        "motor_type": category("Тип двигателя", 12, "Щеточный/бесщеточный"),
        "pendulum_present": flag("Маятниковый ход", 13, "Наличие маятникового хода", "Маятниковый режим"),
        "vacuum_connection": flag("Подключение пылесоса", 7, "Возможность подключения пылесоса", "Подключение к пылесосу"),
        "stroke_length_mm": number("Амплитуда хода", 9, "мм", 1, "Длина хода", "Ход пилки"),
    },
    "rotary_hammer": {
        "chuck_type": category("Тип патрона", 18, required=True),
        "input_power_w": power("Мощность", 17, required=True),
        "impact_energy_j": number("Энергия удара", 25, "Дж", .10, required=True),
        "max_rpm": number("Максимальная скорость вращения", 12, "об/мин", .10),
        "concrete_drill_mm": number("Макс. диаметр сверления бетона", 20, "мм", 2, "Максимальный диаметр сверления в бетоне", "Диаметр сверления бетон"),
        "tool_class": category("Класс инструмента", 8, "Назначение", "Класс"),
    },
    "concrete_mixer": {
        "drum_capacity_l": number("Объём барабана", 30, "л", .10, required=True),
        "crown_material": category("Материал венца", 17, required=True),
        "input_power_w": power("Мощность", 20, required=True),
        "ready_mix_l": number("Объём готовой смеси", 18, "л", .10, "Объем готового раствора", "Объём готового замеса", "Рабочий объем"),
        "drum_rpm": number("Частота вращения барабана", 8, "об/мин", .10, "Частота вращения", "Скорость вращения барабана"),
        "mix_output_lh": number("Производительность", 7, "л/ч", .15, "Производительность за час"),
    },
    "compressor": {
        "compressor_type": category("Тип компрессора", 17, required=True),
        "receiver_capacity_l": number("Объём ресивера", 19, "л", .10, required=True),
        "compressor_engine_type": category("Тип двигателя", 10, required=True),
        "flow_rate_lmin": number("Производительность", 20, "л/мин", .10, required=True),
        "pressure_bar": number("Максимальное давление", 12, "бар", 1, required=True),
        "compressor_lubrication": category("Тип смазки", 13, "Смазка", "Масляный / безмасляный", required=True),
        "compressor_drive_type": category("Тип привода", 9, "Привод компрессора"),
    },
    "grain_crusher": {
        "input_power_w": power("Мощность", 27, required=True),
        "throughput_kgh": number("Производительность", 35, "кг/ч", .10, required=True),
        "grain_crusher_body_form": category("Форма корпуса", 20),
        "hopper_capacity_l": number("Ёмкость бункера", 18, "л", .10),
    },
    "washstand": {
        "washstand_body_material": category("Материал корпуса", 30),
        "tank_capacity_l": number("Ёмкость бака", 30, "л", 2, "Объём бака", required=True),
        "water_heating_present": flag("Наличие подогрева", 40, "Подогрев воды", required=True),
    },
    "vibratory_plate": {
        "weight_kg": number("Вес", 22, "кг", .10, "Масса", required=True),
        "water_tank_present": flag("Наличие бака для воды", 8, "Бак для воды"),
        "motor_power_w": power("Мощность", 15, "Мощность двигателя", required=True),
        "compaction_depth_cm": number("Глубина уплотнения", 19, "см", 3, required=True),
        "reverse_present": flag("Наличие реверса", 20, "Реверс", required=True),
        "water_tank_volume_l": number("Объём бака для воды", 7, "л", 1, "Ёмкость бака для воды"),
        "vibration_frequency_hz": number("Частота вибрации", 9, "Гц", .10, "Частота вибраций"),
    },
    "agricultural_machine": {
        "motor_power_w": power("Мощность", 24, "Мощность двигателя", required=True),
        "gears_forward": number("Число передач вперёд", 12, "шт", 0, "Количество передних передач"),
        "gears_reverse": number("Число передач назад", 8, "шт", 0, "Количество задних передач"),
        "cultivation_width_cm": number("Ширина культивации", 24, "см", 5, "Ширина обработки", required=True),
        "low_gear_present": flag("Пониженная передача", 17, "Наличие пониженной передачи", "Пониженная первая передача"),
        "wheel_diameter_cm": number("Диаметр колёс", 15, "см", 3),
    },
    "welding_inverter": {
        "welding_machine_type": category("Тип аппарата", 15, "Тип сварочного аппарата", required=True),
        "input_power_w": power("Мощность", 17, "Потребляемая мощность"),
        "max_welding_current_a": number("Максимальный ток MMA", 30, "А", .10, "Максимальный ток MMA", "Ток MMA", "Сварочный ток", required=True),
        "max_electrode_diameter_mm": number("Максимальный диаметр электрода MMA", 18, "мм", .10),
        "duty_cycle_pct": number("Продолжительность нагрузки MMA", 20, "%", 10),
    },
    "welding_semi_auto": {
        "welding_processes": category("Тип сварки MIG/MAG", 13, "Тип сварки", "Возможный режим работы", required=True),
        "input_power_w": power("Потребляемая мощность", 13),
        "max_electrode_diameter_mm": number("Диаметр электрода MIG/MAG", 0, "мм", .10, "Диаметр плавящегося электрода MIG/MAG"),
        "wire_diameter_mm": number("Диаметр проволоки MIG/MAG", 15, "мм", .10, "Диаметр проволоки", "Диаметр сварочной проволоки"),
        "max_welding_current_a": number("Максимальный ток MIG/MAG", 23, "А", .10, "Максимальный ток MIG/MAG", "Ток MIG/MAG", "Max ток MIG/MAG", "Сварочный ток", required=True),
        "max_spool_weight_kg": number("Максимальный вес катушки", 14, "кг", .10, "Емкость катушки", "Масса катушки", "Максимальная масса катушки"),
        "display_present": flag("Дисплей", 6, "Наличие дисплея"),
        "synergy_present": flag("Наличие режима синергии", 10, "Синергетический режим"),
    },
    "drainage_pump": {
        "water_type": category("Тип воды", 17, "Качество воды", "Тип перекачиваемой воды", "Перекачиваемая вода", "Вода", required=True),
        "flow_rate_lmin": number("Пропускная способность", 21, "л/мин", .10, "Производительность", required=True),
        "max_immersion_depth_m": number("Глубина погружения", 12, "м", 1, "Максимальная глубина погружения", "Макс. глубина погружения"),
        "max_pumping_depth_m": number("Глубина откачки", 9, "м", 1, "Максимальная глубина откачки"),
        "pressure_bar": number("Давление", 9, "бар", .10, "Максимальное давление"),
        "input_power_w": power("Мощность", 13, required=True),
        "pump_body_material": category("Материал корпуса", 8),
        "filter_particle_mm": number("Размер фильтруемых частиц", 11, "мм", 2),
    },
    "fecal_pump": {
        "input_power_w": power("Мощность", 12),
        "pressure_bar": number("Давление", 8, "бар", .10, "Максимальное давление"),
        "grinder_present": flag("Измельчитель", 16, "Наличие измельчителя", required=True),
        "pump_body_material": category("Материал корпуса", 11),
        "flow_rate_lmin": number("Пропускная способность", 16, "л/мин", .10, "Производительность", required=True),
        "max_head_m": number("Максимальный напор", 16, "м", 2, required=True),
        "max_immersion_depth_m": number("Глубина погружения", 9, "м", 1, "Максимальная глубина погружения"),
        "filter_particle_mm": number("Размер фильтруемых частиц", 12, "мм", 2),
    },
    "borehole_pump": {
        "operating_principle": category("Тип насоса", 20, "Принцип действия", required=True),
        "flow_rate_lmin": number("Пропускная способность", 20, "л/мин", .10, "Производительность", required=True),
        "max_head_m": number("Высота подъёма", 19, "м", 2, "Максимальный напор", required=True),
        "input_power_w": power("Мощность", 12),
        "max_immersion_depth_m": number("Глубина погружения", 10, "м", 1, "Максимальная глубина погружения"),
        "water_type": category("Тип воды", 12, required=True),
        "cable_length_m": number("Длина кабеля", 7, "м", 2, "Длина сетевого кабеля"),
    },
    "battery_pruner": {
        "device_type": category("Тип", 0, required=True),
        "tool_type": category("Тип инструмента", 0, required=True),
        "power_source": category("Тип питания", 0, required=True),
        "voltage_v": number("Напряжение АКБ", 19, "В", 0, "Напряжение", required=True),
        "battery_capacity_ah": number("Ёмкость АКБ", 13, "А·ч", .15),
        "max_cut_diameter_mm": number("Максимальный диаметр реза", 40, "мм", 3, "Максимальная толщина среза", required=True),
        "motor_type": category("Тип двигателя", 13, "Щёточный / бесщёточный двигатель"),
        "battery_count": number("Количество АКБ", 10, "шт", 0, "Количество аккумуляторов", "Кол-во аккумуляторов в комплекте", required=True),
        "case_present": flag("Наличие кейса", 5, "Кейс в комплекте"),
    },
    "leaf_blower": {
        "device_type": category("Тип", 0, required=True),
        "power_source": category("Тип питания", 0, required=True),
        "construction": category("Конструкция", 8, "Формат воздуходувки"),
        "air_speed_ms": number("Скорость воздушного потока", 25, "м/с", .10, "Скорость обдува", required=True),
        "airflow_m3h": number("Объём воздушного потока", 30, "м³/ч", .10, "Расход воздуха", required=True),
        "motor_power_w": power("Мощность двигателя", 19, "Номинальная мощность двигателя"),
        "fuel_power_w": power("Мощность топливного двигателя", 19),
        "battery_voltage_v": number("Напряжение аккумулятора", 12, "В", 0),
        "battery_capacity_ah": number("Ёмкость аккумулятора", 7, "А·ч", .15),
        "functions": category("Рабочие режимы", 18, "Функции"),
    },
    "earth_auger": {
        "device_type": category("Тип инструмента", 0, required=True),
        "engine_type": category("Тип двигателя", 8, required=True),
        "fuel_power_w": power("Мощность", 22, "Мощность топливного двигателя", required=True),
        "rpm": number("Обороты", 11, "об/мин", .15, "Количество оборотов", "Кол-во оборотов"),
        "engine_cc": number("Объём двигателя", 17, "см³", 3, "Рабочий объём двигателя", required=True),
        "max_auger_diameter_mm": number("Максимальный диаметр бурения", 25, "мм", 20, "Макс. диаметр бура", required=True),
        "shaft_diameter_mm": number("Диаметр посадочного отверстия", 10, "мм", 0, "Посадочный диаметр шнека", "Диаметр выходного вала", required=True),
        "auger_included": flag("Шнек в комплекте", 7, "Бур в комплекте", "Наличие шнека"),
    },
    "sprayer": {
        "device_type": category("Тип инструмента", 0, required=True),
        "power_source": category("Тип питания", 0, required=True),
        "carry_type": category("Вид переноски", 13, "Конструкция", required=True),
        "tank_capacity_l": number("Объём бака", 33, "л", 0, "Объём емкости", "Объём бака для смеси", required=True),
        "flow_rate_lmin": number("Производительность", 19, "л/мин", .10),
        "spray_radius_m": number("Радиус опрыскивания", 10, "м", 1),
        "voltage_v": number("Напряжение", 13, "В", 0),
        "battery_capacity_ah": number("Ёмкость аккумулятора", 12, "А·ч", .15),
        "fuel_power_w": power("Мощность бензинового двигателя", 15, "Мощность"),
        "engine_cc": number("Объём двигателя", 10, "см³", 3),
    },
}

PROFILE_KEYS = frozenset(PROFILE_FIELDS)
DECLARED_ALIASES = {}
for profile, fields in PROFILE_FIELDS.items():
    for key, definition in fields.items():
        DECLARED_ALIASES.setdefault(key, definition)


def power_source(text):
    text = words(text)
    if any(fragment in text for fragment in ("аккумуля", "battery", "cordless")):
        return "battery"
    if any(fragment in text for fragment in ("бензин", "petrol", "gasoline", "двс", "fuel")):
        return "gasoline"
    if any(fragment in text for fragment in ("сетев", "электр", "electric", "mains", "230 в", "сеть", "от сети")):
        return "mains"
    return ""


def new_profile_for(label):
    text = words(label)
    kind = power_source(text)
    if "стабилизатор" in text and ("напряж" in text or "асн" in text):
        return "voltage_stabilizer"
    if "генератор" in text and not any(part in text for part in ("генератор пара", "генератор дыма")):
        return "generator"
    if "газонокосил" in text:
        return {"gasoline": "gas_mower", "mains": "electric_mower"}.get(kind, "")
    if "триммер" in text or "мотокос" in text or "бензокос" in text or "электрокос" in text:
        if "мотокос" in text or "бензокос" in text:
            return "gas_trimmer"
        if "электрокос" in text:
            return "electric_trimmer"
        return {"gasoline": "gas_trimmer", "mains": "electric_trimmer"}.get(kind, "")
    if re.search(r"\bдровокол\b", text) and not re.search(r"\b(ручной|механический)\b", text):
        return "log_splitter"
    if "мойк" in text and any(part in text for part in ("высокого давления", "автомобильная мойка", "минимойка")):
        return "pressure_washer"
    if "мотопомп" in text:
        return "motor_pump"
    if any(part in text for part in ("скарификатор", "вертикуттер")):
        return "scarifier"
    return ""


def is_fecal_title(title):
    return bool(re.search(r"\bфекальн(?:ый|ая|ое|ые|ого|ой|ых|ому|ым|ыми|ую|ом)\b", words(title)))


def is_generator_accessory(title, path=""):
    return path.startswith("/generator_accessories/") or bool(
        re.search(r"\bавр для (?:бензо|электро)?генератор", words(title))
    )


def eligible_product(profile, row):
    title = row.get("model") or row.get("product_name")
    if not title:
        return profile != "fecal_pump"
    name = words(title)
    spec = row.get("specs_normalized") or {}
    source = power_source(spec.get("power_source")) or power_source(name)
    accessory = re.search(
        r"\b(?:чехол|адаптер|барабан|батарея|аккумулятор|шланг|нож|лезвие|шнек|удлинитель|ремень|"
        r"держатель|двигатель|катушка|колесо|фильтр|сопло|насадка|насадки|вал|колун|подставка)\b.*\bдля\b", name
    )
    accessory_paths = ("/garden_apps/", "/lawn_equipment_accessories/", "/equipment_apps/")
    path=urlsplit(str(row.get("product_url") or "")).path
    if profile == "generator" and is_generator_accessory(title, path):
        return False
    if profile in PROFILE_KEYS and (
        accessory or "запчаст" in name or "ремкомплект" in name
        or path.startswith(accessory_paths)
    ):
        return False
    if profile in PROFILE_SCOPES:
        if profile in ("electric_mower", "electric_trimmer") and source == "battery":
            return False
        return new_profile_for(name) == profile or bool(
            row.get("subgroup") and new_profile_for(row["subgroup"] + " " + str(title)) == profile
        )
    if profile == "leaf_blower":
        return (
            ("воздуходув" in name or ("садов" in name and "пылесос" in name))
            and not path.startswith("/vacuum/")
            and not any(part in name for part in ("для компьютеров", "сжатый воздух", "фен воздуходув"))
        )
    if profile == "jigsaw":
        return (
            not path.startswith(("/hacksaws/", "/woodworking_machinery/"))
            and not re.search(r"\b(?:полот(?:н|ен)\w*|пилк\w*)\s+для\s+\w*лобзик|\bлобзиковый станок\b", name)
        )
    if profile == "concrete_mixer":
        return (
            not path.startswith(("/kids_tool_sets/", "/construction_toys/", "/cars_transport/", "/toy_sets/"))
            and not re.search(r"\b(?:игруш\w*|конструктор|бетоновоз)\b", name)
        )
    if profile == "battery_pruner":
        return (
            "секатор" in name
            and not any(part in name for part in ("кусторез", "ножниц", "садовые ножи", "сучкорез", "пила", "пилой", "пилу"))
            and source in ("", "battery")
            and not any(part in name for part in ("ручной", "механический", "пневматическ"))
        )
    if profile == "earth_auger":
        device = bool(re.search(r"\b(?:мотобур|бензобур|землебур|earth auger)\w*", name))
        return device and not re.search(r"^(?:(?:комплект|набор)\s+)?(?:шнек|удлинител|буры? для)\w*", name)
    if profile == "sprayer":
        return (
            "опрыскив" in name
            and not any(part in name for part in ("помпов", "пульверизатор", "механическ", "ручной насос"))
            and source in ("", "battery", "gasoline")
            and not ("ручн" in name and not source)
        )
    if profile == "fecal_pump":
        return "насос" in name and is_fecal_title(title)
    if profile == "drainage_pump":
        return "насос" in name and not is_fecal_title(title) and "дренаж" in name
    if profile == "impact_drill":
        return (
            "дрел" in name
            and not any(part in name for part in ("перфоратор", "безудар", "без удара", "шуруповерт", "дрель миксер"))
            and spec.get("impact_present") is not False
            and ("удар" in name or spec.get("impact_present") is True or row.get("_discovery") is True)
        )
    if profile == "rotary_hammer":
        modes = words(spec.get("operating_modes"))
        if "отбойный молоток" in name:
            return False
        return not (any(term in modes for term in ("долблен", "chisell", "долото"))
                    and not any(term in modes for term in ("сверлен", "бурен", "drill")))
    if profile == "cordless_screwdriver":
        return (
            "шуруповерт" in name and source in ("", "battery")
            and not any(part in name for part in ("гайковерт", "винтоверт", "перфоратор"))
        )
    return True


def competitor_exclusion(profile, row):
    brand = product_brand(row)
    if brand in OWN_BRANDS:
        return "own_brand"
    if brand in EXCLUDED_BRANDS:
        return "excluded_brand"
    if not eligible_product(profile, row):
        return "wrong_product_type"
    return None


def comparison_rules(profile, previous):
    """Use historical aliases and supplemental attributes as parsing evidence."""
    overrides = PROFILE_FIELDS.get(profile)
    if overrides is None:
        return previous
    previous = {row["spec_key"]: row for row in previous}
    merged = []
    for key, definition in overrides.items():
        legacy = previous.pop(key, {})
        rule = {**definition, "spec_key": key, "comparison_profile": profile}
        if definition["direction"] == "neutral" and legacy.get("direction") in ("higher", "lower"):
            rule["direction"] = legacy["direction"]
        rule["aliases"] = list(dict.fromkeys([*definition["aliases"], *(legacy.get("aliases") or [])]))
        exclusions = TYPE_FIELD_EXCLUSIONS.get(profile)
        if exclusions:
            rule["applies_to"] = [label for source, label in TYPE_LABELS.items()
                                  if source in exclusions and key not in exclusions[source]]
        # Legacy alias groups cannot safely resolve these physically separate quantities.
        if (profile, key) in {
            ("compressor", "pressure_bar"), ("welding_semi_auto", "max_electrode_diameter_mm"),
        }:
            rule["aliases"] = definition["aliases"]
        merged.append(rule)
    for key, definition in AUX_FIELDS.get(profile, {}).items():
        if key not in overrides:
            legacy = previous.pop(key, {})
            aliases = list(dict.fromkeys([*definition["aliases"], *(legacy.get("aliases") or [])]))
            merged.append({"spec_key": key, **definition, "aliases": aliases})
    for row in previous.values():
        merged.append({**row, "weight": 0.0, "critical": False})
    if profile == "welding_semi_auto":
        total = sum(row["weight"] for row in merged)
        for rule in merged:
            rule["weight"] /= total
    return merged


AUX_FIELDS = {
    "impact_drill": {"device_type": category("Тип", 0, "Тип устройства", required=True)},
    "cordless_screwdriver": {
        "device_type": category("Тип", 0, "Тип устройства", required=True),
        "battery_voltage_v": number("Класс напряжения аккумулятора", 0, "В", 0, "Напряжение аккумулятора", "Напряжение АКБ"),
    },
    "rotary_hammer": {"operating_modes": category("Режимы работы", 0, "Режимы", "Режим работы")},
    "paint_sprayer": {
        "device_type": category("Тип краскопульта", 0, "Тип", "Тип устройства", required=True),
        "power_source": category("Источник питания", 0, "Тип питания", "Питание", required=True),
    },
    "jigsaw": {
        "device_type": category("Тип", 0, "Тип устройства", required=True),
        "power_source": category("Тип питания", 0, "Источник питания", required=True),
    },
    "washstand": {"washstand_class": category("Вид умывальника", 0, required=True)},
    "compressor": {
        "compressor_voltage_v": category("Напряжение", 0, "Напряжение сети"),
        "flow_rate_input_lmin": number("Производительность на входе", 0, "л/мин", .10),
        "flow_rate_output_lmin": number("Производительность на выходе", 0, "л/мин", .10),
    },
    "agricultural_machine": {
        "agri_machine_type": category("Тип техники", 0, required=True),
        "agri_power_source": category("Тип питания", 0, required=True),
        "pto_present": flag("Вал отбора мощности", 0, "ВОМ"),
        "transmission_gears": category("Тип передач", 0),
    },
    "welding_inverter": {
        "welding_processes": category("Режимы сварки", 0, "Тип сварки", "Виды сварки", "Возможный режим работы", required=True),
        "mains_voltage_v": category("Напряжение сети", 0, "Входное напряжение"),
        "duty_cycle_current_a": number("Ток замера ПН", 0, "А", .10),
        "duty_temperature_c": number("Температура замера ПН", 0, "°C", 1, "Температура измерения ПН"),
    },
    "welding_semi_auto": {
        "mains_voltage_v": category("Напряжение сети", 0, "Входное напряжение"),
        "min_welding_current_a": number("Минимальный ток MIG/MAG", 0, "А", .10),
    },
    "borehole_pump": {
        "max_pumping_depth_m": number("Глубина откачки", 0, "м", 1),
        "well_diameter_mm": number("Диаметр скважины", 0, "мм", 5),
    },
    "leaf_blower": {"engine_type": category("Тип двигателя", 0, "Двигатель")},
    "sprayer": {
        "application_area": category("Область применения", 0),
        "battery_type": category("Тип аккумулятора", 0),
        "fuel_engine_type": category("Тип бензинового двигателя", 0, "Тип двигателя"),
        "fuel_tank_l": number("Объём топливного бака", 0, "л", .10),
    },
}

FIELD_UNITS = {
    "Вт": ((r"квт|kw", 1000), (r"л\s*\.?\s*с\.?|ps", 735.49875), (r"hp", 745.699872), (r"вт|w", 1)),
    "мм": ((r"мм|mm", 1), (r"см|cm", 10), (r"м|m", 1000)),
    "см": ((r"мм|mm", .1), (r"см|cm", 1), (r"м|m", 100)),
    "м": ((r"мм|mm", .001), (r"см|cm", .01), (r"м|m", 1)),
    "л": ((r"мл|ml", .001), (r"м3|m3", 1000), (r"л|l", 1)),
    "л/мин": (
        (r"м3\s*/\s*(?:час(?:ов)?|ч|h)", 1000 / 60), (r"(?:л|l)\s*/\s*(?:час(?:ов)?|ч|h)", 1 / 60),
        (r"(?:л|l)\s*/\s*(?:с|s)", 60), (r"(?:л|l)\s*/\s*(?:мин|min)", 1),
    ),
    "л/ч": ((r"м3\s*/\s*(?:час(?:ов)?|ч|h)", 1000), (r"(?:л|l)\s*/\s*(?:мин|min)", 60), (r"(?:л|l)\s*/\s*(?:час(?:ов)?|ч|h)", 1)),
    "м³/ч": ((r"(?:м3|m3)\s*/\s*(?:час(?:ов)?|ч|h)", 1), (r"(?:м3|m3)\s*/\s*(?:мин|min)", 60),
             (r"(?:м3|m3)\s*/\s*(?:с|s)", 3600), (r"(?:л|l)\s*/\s*(?:с|s)", 3.6),
             (r"(?:л|l)\s*/\s*(?:мин|min)", .06)),
    "м/с": ((r"(?:км|km)\s*/\s*(?:ч|h)", 1/3.6), (r"(?:м|m)\s*/\s*(?:с|s)", 1)),
    "бар": ((r"мпа|mpa", 10), (r"кпа|kpa", .01), (r"бар|bar", 1)),
    "т": ((r"кн|kn", 1 / 9.80665), (r"кгс|kgf", .001), (r"тс|т|tf|t", 1)),
    "Гц": ((r"гц|hz", 1), (r"(?:вибр|кол|уд)\.?\s*/\s*мин", 1 / 60)),
    "см³": ((r"см3|cm3|cc", 1), (r"л|l", 1000)),
}
NUMBER = r"([-−+]?\d+(?:[.,]\d+)?)"


def metric_value(key, text, unit):
    text = unicodedata.normalize("NFKC", str(text)).casefold().replace("−", "-").strip()
    if key == "minimum_pressure_bar" and any(word in text for word in ("рабоч", "operating", "working")):
        return None
    if key == "nominal_input_v" and re.search(NUMBER + r"\s*(?:[-–—…]|до)\s*" + NUMBER, text):
        return None
    if key == "active_power_w" and re.search(r"(?:к?ва|k?va|вольт\s*[-–· ]?ампер)", text):
        return None
    if key == "max_viscosity_sec" and re.search(r"сст|cst|мпа|mpa|пас|pa\s*[·.]?\s*s", text):
        return None
    if key == "mowing_height_mm":
        text = re.sub(r"^\d+(?:[.,]\d+)?\s*[-–…]+\s*(?=\d)", "", text)
    if key == "cutting_width_mm" and any(word in text for word in ("нож", "диск")):
        line_width = re.search(NUMBER + r"\s*(мм|mm|см|cm|м|m)\s*\(?\s*леск", text)
        if line_width is None:
            return None
        text = line_width.group(1) + " " + line_width.group(2)
    possibilities = []
    factors = FIELD_UNITS.get(unit, ())
    if unit == "Вт":
        # The labelled output power is the authoritative value when explicitly
        # provided in W. Contradictions remain in the stored raw observations.
        factors = tuple(factor for factor in factors if not any(x in factor[0] for x in ("л\\s", "hp")))
        if not any(re.search(NUMBER + r"\s*(?:" + spec + r")(?![\w/])", text) for spec, _ in factors):
            factors = FIELD_UNITS[unit]
    for pattern, factor in factors:
        for match in re.finditer(NUMBER + r"\s*(?:" + pattern + r")(?![\w/])", text):
            possibilities.append(float(match.group(1).replace(",", ".")) * factor)
    if possibilities:
        if unit in ("Вт","м³/ч","м/с") and max(possibilities) > min(possibilities) * 1.09:
            return None
        return round(max(possibilities), 3)
    if unit in ("В", "А", "Вт", "А·ч", "об/мин", "шт", "%", "°C", "Дж", "Н·м", "кг", "кг/ч", "DIN·с", "ход/мин"):
        allowed_units = {
            "В": r"в|v", "А": r"а|a", "А·ч": r"а\W?ч|ah|a\W?h",
            "об/мин": r"об/мин|об\.\s*в\s*мин|rpm|мин[-−]?1", "шт": r"шт(?:\.|уки)?",
            "%": r"%", "°C": r"°\s*[сc]", "Дж": r"дж|j", "Н·м": r"н\W?м|nm",
            "кг": r"кг|kg", "кг/ч": r"кг/ч|kg/h", "DIN·с": r"din\s*[сs]?|[сs]|сек",
            "ход/мин": r"ход(?:ов)?/мин|spm",
        }
        if unit in allowed_units:
            match = re.search(NUMBER + r"\s*(?:" + allowed_units[unit] + r")(?!\w)", text)
            if match:
                return float(match.group(1).replace(",", "."))
    if re.fullmatch(NUMBER, text):
        return float(text.replace(",", "."))
    return None


def canonical_category(key, value):
    phrase = words(value)
    if key == "generator_voltage_class":
        phases = {
            "однофазный": "1p", "однофазная": "1p", "1 фаза": "1p", "1": "1p", "1p": "1p",
            "трехфазный": "3p", "трехфазная": "3p", "3 фазы": "3p", "3": "3p", "3p": "3p",
        }
        if phrase in phases:
            return phases[phrase]
        presence = set(re.findall(r"\b(?:220|230|380|400)\b", phrase))
        if presence & {"380", "400"}:
            return "3p"
        if presence & {"220", "230"}:
            return "1p"
        return None
    if key == "generator_fuel":
        if "дизел" in phrase or "diesel" in phrase:
            return "diesel"
        fuel = power_source(phrase)
        gas = re.search(r"\b(?:газ|газов\w*|пропан\w*|lpg)\b", phrase)
        if fuel == "gasoline":
            return "dual" if gas else "gasoline"
        return "gas" if gas else None
    if key == "generator_type":
        if "инвертор" in phrase or "inverter" in phrase:
            return "inverter"
        if "асинхрон" in phrase:
            return "asynchronous"
        if "синхрон" in phrase:
            return "synchronous"
        return None
    if key == "outlet_types":
        types = set()
        outlet_text = unicodedata.normalize("NFKC", str(value)).casefold()
        for voltage, separators, amperage in re.findall(
            r"(220|230|380|400)\s*[вv]([^;\n]{0,20}?)(\d{2})\s*[аa]\b", outlet_text,
        ):
            if not re.search(r"\b(?:220|230|380|400)\b", separators):
                types.add(("230" if voltage in {"220", "230"} else "400") + "/" + amperage)
        for amperage, separators, voltage in re.findall(
            r"\b(16|32)\s*[аa]\b([^;\n]{0,20}?)(220|230|380|400)\s*[вv]\b", outlet_text,
        ):
            if not re.search(r"\b(?:220|230|380|400)\b", separators):
                types.add(("230" if voltage in {"220", "230"} else "400") + "/" + amperage)
        if any(part in phrase for part in ("schuko", "тип f", "type f")):
            types.add("schuko")
        if "usb" in phrase:
            types.add("usb")
        if "cee" in phrase or "силовая" in phrase:
            types.add("cee")
        return "+".join(sorted(types)) or None
    if key == "stabilizer_type":
        for markers, family in (
            (("релейн", "relay"), "relay"), (("электромехан", "servo"), "electromechanical"),
            (("инвертор", "inverter"), "inverter"), (("тиристор", "thyristor"), "thyristor"),
            (("симистор", "triac"), "triac"),
        ):
            if any(marker in phrase for marker in markers):
                return family
        return None
    if key == "tool_class" or key == "washer_class":
        if any(part in phrase for part in ("бытов", "domestic", "consumer")):
            return "domestic"
        if any(part in phrase for part in ("полупроф", "semi professional")):
            return "semiprofessional"
        if any(part in phrase for part in ("профессиональн", "professional")):
            return "professional"
        return None
    if key == "compressor_drive_type" and not any(part in phrase for part in ("ременн", "прям", "belt", "direct", "coax")):
        return None
    if key == "self_propelled":
        if "несамоход" in phrase or "не самоход" in phrase:
            return False
    return phrase or None


def extra_value(key, value, rule):
    if rule["direction"] == "boolean":
        phrase = words(value)
        if key == "display_present":
            if any(marker in phrase for marker in ("без дисплея", "дисплей отсутствует")) or phrase == "светодиодная":
                return False
            if any(marker in phrase for marker in ("дисплей", "lcd", "led экран")) or phrase == "led":
                return True
        if key == "water_intake" and any(part in phrase for part in ("бочк", "емкост", "резервуар")):
            return True
        if phrase in {"нет", "false", "0", "отсутствует"} or any(
            phrase.startswith(prefix) for prefix in ("нет ", "отсутствует ", "без ", "не самоход", "несамоход")
        ):
            return False
        if phrase in {"да", "true", "1", "есть", "присутствует", "самоходная", "самоходный"} or any(
            phrase.startswith(prefix) for prefix in ("да ", "есть ", "присутствует ")
        ):
            return True
        return None
    if rule["direction"] == "categorical":
        return canonical_category(key, value)
    return metric_value(key, value, rule["unit"])


TYPE_FIELD_EXCLUSIONS = {
    "leaf_blower": {
        "gasoline": {"motor_power_w", "battery_voltage_v", "battery_capacity_ah"},
        "mains": {"fuel_power_w", "battery_voltage_v", "battery_capacity_ah"},
        "battery": {"fuel_power_w", "motor_power_w"},
    },
    "sprayer": {
        "gasoline": {"voltage_v", "battery_capacity_ah"},
        "battery": {"fuel_power_w", "engine_cc"},
    },
}
TYPE_LABELS = {"gasoline": "Бензиновые", "mains": "Сетевые", "battery": "Аккумуляторные"}


def applicable_fields(profile, fields, source):
    excluded = TYPE_FIELD_EXCLUSIONS.get(profile, {}).get(source, set())
    return {key: rule for key, rule in fields.items() if key not in excluded}


def method_variants(profile, rules):
    fields = {rule["spec_key"]: rule for rule in rules if float(rule["weight"]) > 0}
    types = TYPE_FIELD_EXCLUSIONS.get(profile)
    if not types:
        return {"": list(fields.values())}
    return {
        label: list(applicable_fields(profile, fields, source).values())
        for source, label in TYPE_LABELS.items() if source in types
    }


def pair_weights(profile, ours, competitor, rules):
    fields = {rule["spec_key"]: rule for rule in rules if float(rule["weight"]) > 0}
    source = power_source(ours.get("power_source")) or power_source(competitor.get("power_source"))
    weights = applicable_fields(profile, fields, source)
    if profile == "cordless_screwdriver" and ours.get("battery_count") == competitor.get("battery_count") == 0:
        weights.pop("battery_capacity_ah", None)
    if profile == "vibratory_plate" and ours.get("water_tank_present") is competitor.get("water_tank_present") is False:
        weights.pop("water_tank_volume_l", None)
    if profile == "pressure_washer" and ours.get("reel_present") is competitor.get("reel_present") is False:
        weights.pop("reel_type", None)
    return weights


def pair_applicable_rules(profile, ours, competitor, rules):
    source=power_source(ours.get("power_source")) or power_source(competitor.get("power_source"))
    fields={rule["spec_key"]:rule for rule in rules}
    return list(applicable_fields(profile,fields,source).values())


def evidence_bounds(profile, ours, competitor, rules, normalize_category):
    """Return a conservative score and an upper bound on missing evidence."""
    weights = pair_weights(profile, ours, competitor, rules)
    unknown_weight = 0.0
    score = 0.0
    denominator = sum(float(rule["weight"]) for rule in weights.values())
    for key, rule in weights.items():
        a, b = ours.get(key), competitor.get(key)
        if a in (None, "") or b in (None, ""):
            unknown_weight += float(rule["weight"])
            continue
        if rule["direction"] == "boolean":
            if not (isinstance(a, bool) and isinstance(b, bool)):
                unknown_weight += float(rule["weight"])
                continue
            match = float(a is b)
        elif rule["direction"] == "categorical":
            a, b = normalize_category(key, a), normalize_category(key, b)
            if not a or not b:
                unknown_weight += float(rule["weight"])
                continue
            match = float(a == b)
        elif isinstance(a, (int, float)) and isinstance(b, (int, float)) and math.isfinite(a) and math.isfinite(b):
            tolerance = rule.get("tolerance", 0)
            if 0 < tolerance < 1:
                tolerance *= max(abs(a), abs(b))
            delta = abs(a - b)
            if delta <= tolerance:
                match = 1.0
            elif tolerance:
                match = max(0.0, 1.0 - (delta / tolerance - 1) * .5)
            else:
                match = 0.0
        else:
            unknown_weight += float(rule["weight"])
            continue
        score += float(rule["weight"]) * match
    if not denominator:
        return 0.0, 100.0
    return round(100 * score / denominator, 2), round(100 * min(1.0, (score + unknown_weight) / denominator), 2)


def evidence_score(profile, ours, competitor, rules, normalize_category):
    return evidence_bounds(profile, ours, competitor, rules, normalize_category)[0]

METHOD_NOTES = {
    "cordless_screwdriver": ["Цена конкурента 85–115% цены нашего SKU на 21vek. Сравнивается одинаковое число АКБ в комплекте."],
    "generator": ["Отклонение ±200 Вт отдельно по номинальной и максимальной мощности. Совпадают топливо, тип, фазность и типы розеток."],
    "battery_pruner": ["Только аккумуляторные секаторы. Кусторезы, ножницы и высоторезы исключаются. Для подтверждённой пары должно совпадать число АКБ в комплекте."],
    "leaf_blower": ["Бензиновые, сетевые и аккумуляторные модели сравниваются в своих типах. Вес мощности двигателя в аккумуляторной подгруппе распределён между напряжением и ёмкостью."],
    "earth_auger": ["Мотобуры без комплектного шнека участвуют. Шнеки, удлинители и аксессуары исключаются."],
    "sprayer": ["Аккумуляторные и бензиновые типы разделены. Требуется совпадение номинального объёма бака и конструкции; у аккумуляторных моделей также типа АКБ."],
    "welding_inverter": ["Только MMA. ПН оценивается при сопоставимом указанном токе и температуре замера."],
    "welding_semi_auto": ["Только MIG/MAG. Данные MMA и TIG не используются для оценки MIG/MAG."],
    "grain_crusher": ["Без подтверждённой формы корпуса возможна только условная альтернатива. Вес формы сохраняется в оценке."],
    "washstand": ["Без подтверждённого материала тумбы или корпуса возможна только условная альтернатива. Материал мойки отдельно."],
    "paint_sprayer": ["Аккумуляторные и сетевые модели сверяются отдельно. Давление проверяется по спецификации."],
    "fecal_pump": ["В наименовании должен быть явно указан фекальный тип насоса."],
    "borehole_pump": ["Принцип работы насоса должен совпадать."],
    "pressure_washer": ["Минимальное, рабочее и максимальное давление не подменяют друг друга."],
    "voltage_stabilizer": ["Активная мощность оценивается в Вт. Мощность в ВА без подтверждённых данных о пересчёте не используется."],
    "jigsaw": ["Глубина реза сравнивается по древесине на обеих карточках."],
}


def method_notes(profile):
    notes = ["Прямой аналог — от 85%, близкий — от 70%, условный — от 55%.",
             "Пропущенные характеристики не увеличивают оценку."] + METHOD_NOTES.get(profile, [])
    if profile in TYPE_FIELD_EXCLUSIONS:
        for label, rules in method_variants(profile, comparison_rules(profile, [])).items():
            weights = ", ".join(f'{rule["label"]} {100 * float(rule["weight"]):g}%' for rule in rules)
            notes.append(f"{label}. {weights}.")
    return notes
