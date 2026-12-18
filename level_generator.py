"""
Ball Polyomino Puzzle - Level Generator v2.

Генерирует уровни головоломки на поле 5x11 (55 клеток) с ПОЛНОСТЬЮ РАБОЧИМ
бэктрекер-солвером: каждый уровень гарантированно имеет решение, потому что
строится из найденной раскладки.

Как это работает:
  1. Для уровня выбирается набор "руки" (фигуры, которые расставляет игрок)
     и набор "фиксированных" фигур (уже лежат на поле).
  2. Солвер пытается замостить всё поле этим набором фигур (бэктрекинг).
  3. Если решение найдено - фиксированные фигуры записываются со своими
     координатами, фигуры руки отдаются игроку. Уровень решаем по построению.

Запуск:
  python3 level_generator.py            # сгенерирует 100 уровней в js/levels.js
  python3 level_generator.py --count 50 # другое количество уровней
"""

import json
import random
import sys
import time
from typing import Dict, List, Optional, Set, Tuple

BOARD_ROWS = 5
BOARD_COLS = 11
TOTAL_AREA = BOARD_ROWS * BOARD_COLS

# --- Фигуры (канонические формы, нормализованные к (0,0)) ---

SHAPES: Dict[str, List[Tuple[int, int]]] = {
    "A": [(0, 0), (1, 0), (2, 0), (3, 0), (4, 0)],   # I-пентамино (линия 5)
    "B": [(0, 0), (1, 0), (2, 0)],                    # I-тримино (линия 3)
    "C": [(0, 0), (1, 0), (0, 1), (1, 1)],            # O-тетрамино (квадрат 2x2)
    "D": [(0, 0), (1, 0), (0, 1)],                    # V-тримино (уголок)
    "E": [(0, 0), (1, 0), (2, 0), (1, 1)],            # T-тетрамино
    "F": [(0, 0), (1, 0), (1, 1), (2, 1)],            # S/Z-тетрамино
    "G": [(0, 0), (0, 1), (0, 2), (1, 0)],            # L-тетрамино
    "H": [(0, 0), (0, 1), (0, 2), (1, 2)],            # J-тетрамино (зеркало L)
    "I": [(0, 0), (2, 0), (0, 1), (1, 1), (2, 1)],    # U-пентамино
    "J": [(0, 0), (0, 1), (0, 2), (1, 0), (2, 0)],    # V-пентамино (уголок 3x3)
    "K": [(0, 0), (0, 1), (0, 2), (0, 3), (1, 1)],    # Y-пентамино
    "L": [(0, 0), (0, 1), (1, 1), (2, 1), (3, 1)],    # N/Z-пентамино
}

AREA = {name: len(cells) for name, cells in SHAPES.items()}


# --- Геометрия ---

def normalize(cells) -> Tuple[Tuple[int, int], ...]:
    min_r = min(r for r, _ in cells)
    min_c = min(c for _, c in cells)
    return tuple(sorted((r - min_r, c - min_c) for r, c in cells))


def rotate(cells):
    return [(c, -r) for r, c in cells]


def reflect(cells):
    return [(r, -c) for r, c in cells]


def get_orientations(name: str, allow_reflect: bool) -> List[Tuple[Tuple[int, int], ...]]:
    """Все уникальные ориентации фигуры (повороты 0/90/180/270 + отражения)."""
    seen: Set[Tuple[Tuple[int, int], ...]] = set()
    result: List[Tuple[Tuple[int, int], ...]] = []
    current = SHAPES[name]
    for _ in range(4):
        for variant in (current, reflect(current)) if allow_reflect else (current,):
            norm = normalize(variant)
            if norm not in seen:
                seen.add(norm)
                result.append(norm)
        current = rotate(current)
    return result


def build_orientation_cache(allow_reflect: bool) -> Dict[str, List[Tuple[Tuple[int, int], ...]]]:
    return {name: get_orientations(name, allow_reflect) for name in SHAPES}


# --- Солвер (бэктрекинг) ---

class NodeBudget:
    """Счётчик узлов перебора с лимитом, чтобы уровень не «зависал»."""

    def __init__(self, limit: int):
        self.limit = limit
        self.used = 0

    def spend(self) -> bool:
        self.used += 1
        return self.used <= self.limit


def solve(board, remaining, orients, budget: NodeBudget,
          pieces_out: Optional[Dict[str, List[Tuple[int, int]]]] = None) -> bool:
    """
    Пытается замостить все пустые клетки поля оставшимися фигурами.
    remaining: список пар (uid, name) - у каждого экземпляра фигуры свой uid.
    При успехе заполняет pieces_out: {uid: [(r, c), ...]}.
    Отсечение: у каждого пустого связного компонента площадь должна быть
    набираться площадями оставшихся фигур.
    """
    if not budget.spend():
        raise TimeoutError

    target = None
    for r in range(BOARD_ROWS):
        for c in range(BOARD_COLS):
            if board[r][c] is None:
                target = (r, c)
                break
        if target:
            break
    if target is None:
        return True  # поле заполнено

    remaining_areas = sorted(AREA[name] for _, name in remaining)
    if not _components_fillable(board, remaining_areas):
        return False

    tr, tc = target

    # Более длинные фигуры пробуем первыми - меньше ветвлений
    order = sorted(range(len(remaining)), key=lambda i: -AREA[remaining[i][1]])
    for idx in order:
        uid, name = remaining[idx]
        rest = [remaining[i] for i in range(len(remaining)) if i != idx]
        for orient in orients[name]:
            # каждая клетка ориентации по очереди "накрывается" целевой клеткой
            for (orow, ocol) in orient:
                dr, dc = tr - orow, tc - ocol
                abs_cells = [(r + dr, c + dc) for r, c in orient]
                ok = True
                for (r, c) in abs_cells:
                    if not (0 <= r < BOARD_ROWS and 0 <= c < BOARD_COLS) or board[r][c] is not None:
                        ok = False
                        break
                if not ok:
                    continue
                for (r, c) in abs_cells:
                    board[r][c] = uid
                if solve(board, rest, orients, budget, pieces_out):
                    if pieces_out is not None:
                        pieces_out[uid] = abs_cells
                    return True
                for (r, c) in abs_cells:
                    board[r][c] = None
    return False


def _components_fillable(board, remaining_areas: List[int]) -> bool:
    """Каждый пустой компонент должен покрываться суммой площадей фигур."""
    visited = [[False] * BOARD_COLS for _ in range(BOARD_ROWS)]
    for r in range(BOARD_ROWS):
        for c in range(BOARD_COLS):
            if board[r][c] is None and not visited[r][c]:
                size = 0
                stack = [(r, c)]
                visited[r][c] = True
                while stack:
                    cr, cc = stack.pop()
                    size += 1
                    for nr, nc in ((cr - 1, cc), (cr + 1, cc), (cr, cc - 1), (cr, cc + 1)):
                        if 0 <= nr < BOARD_ROWS and 0 <= nc < BOARD_COLS \
                                and board[nr][nc] is None and not visited[nr][nc]:
                            visited[nr][nc] = True
                            stack.append((nr, nc))
                if not _area_representable(size, remaining_areas):
                    return False
    return True


def _area_representable(size: int, areas: List[int]) -> bool:
    """Можно ли набрать площадь size из подмножества multiset площадей areas."""
    if size == 0:
        return True
    reachable = {0}
    for a in areas:
        reachable |= {s + a for s in reachable if s + a <= size}
    return size in reachable


def try_solve_layout(pieces_in: List[Tuple[str, str]], allow_reflect: bool,
                     budget_limit: int = 120000) -> Optional[Dict[str, List[Tuple[int, int]]]]:
    """Пытается замостить поле набором фигур. Возвращает раскладку {uid: cells} или None."""
    if sum(AREA[name] for _, name in pieces_in) != TOTAL_AREA:
        return None
    board = [[None] * BOARD_COLS for _ in range(BOARD_ROWS)]
    orients = build_orientation_cache(allow_reflect)
    pieces: Dict[str, List[Tuple[int, int]]] = {}
    try:
        if solve(board, list(pieces_in), orients, NodeBudget(budget_limit), pieces):
            return pieces
    except TimeoutError:
        return None
    return None


# --- Подбор наборов фигур ---

def find_multiset(target_area: int, max_pieces: int, rng: random.Random,
                  exclude: List[str] = None) -> Optional[List[str]]:
    """Случайный набор фигур суммарной площадью target_area (площади 3/4/5)."""
    names = [n for n in SHAPES if n not in (exclude or [])]

    def backtrack(cur: List[str], remaining: int) -> Optional[List[str]]:
        if remaining == 0:
            return cur[:]
        if remaining < 3 or len(cur) >= max_pieces:
            return None
        candidates = names[:]
        rng.shuffle(candidates)
        for n in candidates:
            a = AREA[n]
            if a <= remaining:
                cur.append(n)
                res = backtrack(cur, remaining - a)
                if res:
                    return res
                cur.pop()
        return None

    return backtrack([], target_area)


# --- Сложность ---

def difficulty_for_level(level_num: int) -> Dict:
    """Прогрессия сложности на 100 уровней."""
    if level_num <= 10:
        return {"hand": 2, "reflect": False, "label": "easy"}
    if level_num <= 25:
        return {"hand": 3, "reflect": False, "label": "easy"}
    if level_num <= 45:
        return {"hand": 4, "reflect": False, "label": "medium"}
    if level_num <= 55:
        return {"hand": 5, "reflect": False, "label": "medium"}
    if level_num <= 70:
        return {"hand": 6, "reflect": True, "label": "hard"}
    if level_num <= 85:
        return {"hand": 7, "reflect": True, "label": "hard"}
    return {"hand": 9, "reflect": True, "label": "expert"}


# --- Генерация уровня ---

def generate_level(level_num: int, rng: random.Random) -> Optional[Dict]:
    diff = difficulty_for_level(level_num)
    allow_reflect = diff["reflect"]

    for _attempt in range(200):
        # 1. Набор фигур руки: ровно diff["hand"] фигур
        hand_names = None
        picked: List[str] = []
        for _ in range(diff["hand"]):
            picked.append(rng.choice(list(SHAPES)))
        hand_names = picked

        fixed_area = TOTAL_AREA - sum(AREA[n] for n in hand_names)
        if fixed_area < 3:
            continue
        fixed_names = find_multiset(fixed_area, 14, rng, exclude=hand_names)
        if fixed_names is None:
            continue

        hand_uids = [(f"{n}#h{i}", n) for i, n in enumerate(hand_names)]
        fixed_uids = [(f"{n}#f{i}", n) for i, n in enumerate(fixed_names)]
        layout = try_solve_layout(hand_uids + fixed_uids, allow_reflect)
        if layout is None:
            continue

        # 2. Разделяем найденную раскладку на fixed/hand по префиксу uid
        fixed_list = [
            {"name": uid.split("#")[0], "cells": [[r, c] for r, c in sorted(cells)]}
            for uid, cells in sorted(layout.items()) if uid.endswith("#f") or "#f" in uid
        ]
        hand_names_out = [uid.split("#")[0] for uid, _ in hand_uids]

        return {
            "id": f"L{level_num:03d}",
            "level": level_num,
            "difficulty": diff["label"],
            "width": BOARD_COLS,
            "height": BOARD_ROWS,
            "reflect": allow_reflect,
            "fixed": fixed_list,
            "hand": hand_names_out,
        }
    return None


def generate_levels(count: int, seed: int = 20260101) -> List[Dict]:
    rng = random.Random(seed)
    levels: List[Dict] = []
    t0 = time.time()
    for i in range(1, count + 1):
        level = generate_level(i, rng)
        if level is None:
            print(f"!! Уровень {i} не сгенерирован (не удалось найти раскладку)")
            continue
        levels.append(level)
    print(f"Сгенерировано {len(levels)}/{count} уровней за {time.time() - t0:.1f}с")
    return levels


def write_levels_js(levels: List[Dict], path: str = "js/levels.js") -> None:
    payload = json.dumps(levels, ensure_ascii=False, separators=(",", ":"))
    with open(path, "w", encoding="utf-8") as f:
        f.write("// Сгенерировано level_generator.py - не редактировать вручную.\n")
        f.write("// Регенерация: python3 level_generator.py\n")
        f.write(f"const LEVELS = {payload};\n")
    print(f"Записано: {path} ({len(levels)} уровней)")


if __name__ == "__main__":
    count = 100
    if "--count" in sys.argv:
        count = int(sys.argv[sys.argv.index("--count") + 1])
    levels = generate_levels(count)
    write_levels_js(levels)
