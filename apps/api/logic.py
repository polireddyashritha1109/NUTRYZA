from typing import Dict, List, Literal, Optional
from pydantic import BaseModel, Field

UNITS: Dict[str, str] = {
    "energy": "kcal", "protein": "g", "carbs": "g", "fat": "g", "saturated": "g",
    "mono": "g", "poly": "g", "fiber": "g", "sugars": "g", "addedSugar": "g",
    "sodium": "mg", "potassium": "mg", "phosphorus": "mg", "calcium": "mg",
    "iron": "mg", "magnesium": "mg", "zinc": "mg", "vitaminA": "µg",
    "vitaminC": "mg", "vitaminD": "µg", "vitaminB12": "µg",
}

NUTRIENT_KEYS = list(UNITS.keys())

ACTIVITY_FACTORS: Dict[str, float] = {
    "sedentary": 1.2,
    "light": 1.375,
    "moderate": 1.55,
    "active": 1.725,
}


class ProfileInput(BaseModel):
    age: int
    height: float
    weight: float
    equation: Literal["female", "male"]
    activity: Literal["sedentary", "light", "moderate", "active"]
    diet: Literal["any", "plant"] = "any"
    carePlan: Optional[str] = None
    allergies: str = ""
    intolerances: str = ""
    dislikes: str = ""
    region: str = ""
    conditions: List[str] = Field(default_factory=list)


class FoodInput(BaseModel):
    id: str
    name: str
    nutrients: Dict[str, Optional[float]]


class PortionRequest(BaseModel):
    food: FoodInput
    grams: float


class ItemInput(BaseModel):
    food: FoodInput
    grams: float


class TotalsRequest(BaseModel):
    items: List[ItemInput]


class DensityRequest(BaseModel):
    food: FoodInput
    key: str


def estimate_profile(profile: ProfileInput) -> Optional[dict]:
    if (
        profile.age < 19
        or profile.age > 78
        or not (120 <= profile.height <= 230)
        or not (35 <= profile.weight <= 300)
        or profile.activity not in ACTIVITY_FACTORS
    ):
        return None

    resting = (
        10 * profile.weight
        + 6.25 * profile.height
        - 5 * profile.age
        + (5 if profile.equation == "male" else -161)
    )
    energy = round(resting * ACTIVITY_FACTORS[profile.activity])
    if energy < 1000 or energy > 5000:
        return None

    eq = profile.equation
    age = profile.age
    dri = {
        "saturated": energy * 0.1 / 9,
        "sodium": 2300,
        "potassium": 3400 if eq == "male" else 2600,
        "calcium": 1200 if (age > 70 or (eq == "female" and age > 50)) else 1000,
        "iron": 18 if (eq == "female" and age <= 50) else 8,
        "magnesium": (400 if age <= 30 else 420) if eq == "male" else (310 if age <= 30 else 320),
        "zinc": 11 if eq == "male" else 8,
        "vitaminA": 900 if eq == "male" else 700,
        "vitaminC": 90 if eq == "male" else 75,
        "vitaminD": 20 if age > 70 else 15,
        "vitaminB12": 2.4,
        "phosphorus": 700,
    }

    return {
        "bmi": profile.weight / ((profile.height / 100) ** 2),
        "resting": resting,
        "energy": energy,
        "protein": energy * 0.2 / 4,
        "carbs": energy * 0.5 / 4,
        "fat": energy * 0.3 / 9,
        "fiber": energy * 0.014,
        "dri": dri,
    }


def scale_portion(food: FoodInput, grams: float) -> Dict[str, Optional[float]]:
    if grams <= 0 or grams > 10000:
        raise ValueError("Enter a portion greater than 0 and at most 10,000 g.")
    return {
        key: (None if food.nutrients.get(key) is None else float(food.nutrients[key]) * grams / 100.0)
        for key in NUTRIENT_KEYS
    }


def compute_totals(items: List[ItemInput]) -> Dict[str, Optional[float]]:
    scaled = [scale_portion(item.food, item.grams) for item in items]
    result: Dict[str, Optional[float]] = {}
    for key in NUTRIENT_KEYS:
        if any(row[key] is None for row in scaled):
            result[key] = None
        else:
            result[key] = sum(row[key] or 0.0 for row in scaled)
    return result


def compute_density(food: FoodInput, key: str) -> Optional[float]:
    energy = food.nutrients.get("energy")
    amount = food.nutrients.get(key)
    if energy and amount is not None:
        return 100.0 * float(amount) / float(energy)
    return None
