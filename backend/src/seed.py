"""Demo data for Delhi. Shelter names are generic demo entries, not live data from any real shelter."""

# (id, name, lat, lng, accepts, bedsTotal, bedsFree, minutes since last update)
SHELTERS = [
    ("s-moolchand", "Moolchand Family Shelter (demo)", 28.5650, 77.2340, ["men", "women", "children"], 20, 1, 120),
    ("s-nizamuddin", "Nizamuddin Family Shelter (demo)", 28.5899, 77.2427, ["men", "women", "children"], 30, 3, 8),
    ("s-aiims", "AIIMS Gate Shelter (demo)", 28.5672, 77.2100, ["men", "women"], 50, 12, 300),
    ("s-lodhi", "Lodhi Road Women & Children Shelter (demo)", 28.5910, 77.2270, ["women", "children"], 25, 4, 20),
    ("s-sarai", "Sarai Kale Khan Shelter (demo)", 28.5893, 77.2580, ["men"], 40, 6, 15),
    ("s-pushta", "Yamuna Pushta Family Shelter (demo)", 28.6560, 77.2490, ["men", "women", "children"], 80, 7, 45),
    ("s-jama", "Jama Masjid Shelter (demo)", 28.6507, 77.2334, ["men"], 40, 0, 10),
    ("s-kashmere", "Kashmere Gate Shelter (demo)", 28.6670, 77.2280, ["men"], 60, 10, 30),
]

# (id, name, lat, lng, hasBlankets)
VOLUNTEERS = [
    ("v-rahul", "Rahul · Moolchand patrol", 28.5660, 77.2360, True),
    ("v-priya", "Priya · Lajpat Nagar patrol", 28.5700, 77.2430, True),
    ("v-imran", "Imran · Nizamuddin patrol", 28.5890, 77.2450, False),
    ("v-simran", "Simran · AIIMS patrol", 28.5690, 77.2080, True),
    ("v-arjun", "Arjun · Kashmere Gate patrol", 28.6660, 77.2290, True),
    ("v-neha", "Neha · Daryaganj patrol", 28.6440, 77.2410, False),
]

# Report presets the UI offers for demos (landmark, lat, lng)
LANDMARKS = [
    ("Moolchand flyover", 28.5645, 77.2345),
    ("AIIMS metro gate", 28.5675, 77.2095),
    ("Nizamuddin station parking", 28.5885, 77.2510),
    ("Kashmere Gate ISBT", 28.6675, 77.2285),
    ("Daryaganj footpath", 28.6440, 77.2405),
]


def shelter_items(now: int) -> list[dict]:
    return [
        {"id": i, "name": n, "lat": la, "lng": ln, "accepts": acc, "bedsTotal": tot, "bedsFree": free,
         "updatedAt": now - mins * 60}
        for i, n, la, ln, acc, tot, free, mins in SHELTERS
    ]


def volunteer_items() -> list[dict]:
    return [
        {"id": i, "name": n, "lat": la, "lng": ln, "hasBlankets": b, "status": "AVAILABLE"}
        for i, n, la, ln, b in VOLUNTEERS
    ]
