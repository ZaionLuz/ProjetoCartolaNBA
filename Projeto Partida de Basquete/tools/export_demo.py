"""Gera src/web/mobile/demo-data.json: rodadas reais do simulador para o modo demo do app (GitHub Pages)."""
import json, os, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from src.storage.database import get_db_manager
from src.storage.seed import seed_database
from src.storage.models import FantasyPlayerScore
from src.fantasy.service import FantasyService

ROUNDS = int(os.environ.get("DEMO_ROUNDS", "16"))
db = os.path.join(tempfile.mkdtemp(), "demo.db")
s = get_db_manager(db).get_session_sync()
seed_database(s, seed=304)
svc = FantasyService(s)
players = svc.market()
out = {"players": [{k: p[k] for k in ("id", "name", "position", "number", "overall", "team", "team_name",
                                      "team_color", "team_color2", "price")} for p in players], "rounds": []}
for _ in range(ROUNDS):
    rnd = svc.current_round()
    games = [{"home": g.home_team.abbreviation, "away": g.away_team.abbreviation,
              "home_color": g.home_team.primary_color, "away_color": g.away_team.primary_color}
             for g in svc.round_games(rnd)]
    status = {p["id"]: p["status"] for p in svc.market()}
    label = svc.round_label(rnd)
    svc.process_round()
    sc = {}
    for row in s.query(FantasyPlayerScore).filter(FantasyPlayerScore.round_id == rnd.id):
        if row.minutes and row.minutes > 0:
            sc[row.player_id] = [row.points, round(row.minutes, 1), row.scout]
    out["rounds"].append({"number": rnd.number, "label": label, "games": games,
                          "teams": sorted({t for g in games for t in (g["home"], g["away"])}),
                          "status": status, "scores": sc})
path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src/web/mobile/demo-data.json")
json.dump(out, open(path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(len(out["players"]), "jogadores,", len(out["rounds"]), "rodadas,", os.path.getsize(path) // 1024, "KB")
