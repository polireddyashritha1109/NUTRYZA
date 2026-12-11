import logging
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from logic import (
    DensityRequest,
    PortionRequest,
    ProfileInput,
    TotalsRequest,
    compute_density,
    compute_totals,
    estimate_profile,
    scale_portion,
)

logging.basicConfig(level=logging.INFO, format="[nutryza-api] %(asctime)s %(levelname)s: %(message)s")
logger = logging.getLogger("nutryza-api")

app = FastAPI(title="Nutryza API", version="0.2.0")
logger.info("Python backend started and ready!")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health_check():
    return {"status": "ok", "service": "nutryza-api"}


@app.post("/api/estimate")
def api_estimate(profile: ProfileInput):
    result = estimate_profile(profile)
    logger.info("estimate age=%s activity=%s -> energy=%s", profile.age, profile.activity, result["energy"] if result else None)
    return {"estimate": result}


@app.post("/api/portion")
def api_portion(req: PortionRequest):
    try:
        return {"nutrients": scale_portion(req.food, req.grams)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/totals")
def api_totals(req: TotalsRequest):
    try:
        return {"nutrients": compute_totals(req.items)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/density")
def api_density(req: DensityRequest):
    return {"density": compute_density(req.food, req.key)}


@app.post("/api/plan")
def api_plan(payload: dict):
    days = payload.get("days", 7)
    energy = payload.get("energy")
    logger.info("meal planner calculation: days=%s target_energy=%s", days, energy)
    return {"status": "logged", "days": days}
