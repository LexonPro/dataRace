"""
SQL AST / Lexical Parser for DataRace.
Extracts Operation Type, Table, Modified Columns, Where Predicates, Isolation Levels, and Key Access Sets.
Supports SQLite, PostgreSQL (%s, %(name)s, $1), SQLAlchemy (:name, ?), aliases, and CTEs.
"""

import re
from typing import Any, Dict, List, Optional, Tuple
from datarace.core.models import IsolationLevel, OpType


_SQL_KEYWORDS = {
    "WHERE", "ON", "SET", "JOIN", "LEFT", "RIGHT", "INNER", "OUTER", "CROSS",
    "FULL", "GROUP", "ORDER", "LIMIT", "HAVING", "FOR", "UNION", "VALUES",
    "AS", "AND", "OR", "RETURNING", "USING",
}


class SQLParser:
    """Lightweight deterministic SQL parser for OLTP transaction tracing."""

    @staticmethod
    def _mask_string_literals(sql: str) -> str:
        """Replaces single-quoted SQL string literals with spaces, preserving offsets."""
        chars = list(sql)
        i = 0
        n = len(chars)
        while i < n:
            if chars[i] == "'":
                chars[i] = " "
                i += 1
                while i < n:
                    if chars[i] == "'" and i + 1 < n and chars[i + 1] == "'":
                        chars[i] = " "
                        chars[i + 1] = " "
                        i += 2
                        continue
                    ch = chars[i]
                    chars[i] = " "
                    i += 1
                    if ch == "'":
                        break
            else:
                i += 1
        return "".join(chars)

    @staticmethod
    def _strip_comments_and_cte(sql: str) -> Tuple[str, int]:
        """
        Skips leading comments and WITH (...) CTE definitions, returning
        (main_statement_slice, offset_in_original_sql).
        """
        n = len(sql)
        i = 0

        def skip_ws_comments(pos: int) -> int:
            while pos < n:
                if sql[pos].isspace():
                    pos += 1
                elif sql.startswith("--", pos):
                    nl = sql.find("\n", pos)
                    pos = n if nl == -1 else nl + 1
                elif sql.startswith("/*", pos):
                    end = sql.find("*/", pos + 2)
                    pos = n if end == -1 else end + 2
                else:
                    break
            return pos

        i = skip_ws_comments(i)
        if not re.match(r"WITH\b", sql[i:], re.IGNORECASE):
            return sql[i:], i

        # Advance past WITH [RECURSIVE]
        i += 4
        i = skip_ws_comments(i)
        rec_match = re.match(r"RECURSIVE\b", sql[i:], re.IGNORECASE)
        if rec_match:
            i = skip_ws_comments(i + rec_match.end())

        # Consume one or more CTEs: name [(cols)] AS (...)
        while i < n:
            name_m = re.match(r'[a-zA-Z_"`][a-zA-Z0-9_"`]*', sql[i:])
            if not name_m:
                break
            i = skip_ws_comments(i + name_m.end())

            # Optional CTE column list
            if i < n and sql[i] == "(":
                i = SQLParser._skip_balanced_parens(sql, i)
                i = skip_ws_comments(i)

            as_m = re.match(r"AS\b", sql[i:], re.IGNORECASE)
            if not as_m:
                break
            i = skip_ws_comments(i + as_m.end())

            # Optional MATERIALIZED / NOT MATERIALIZED
            mat_m = re.match(r"(?:NOT\s+)?MATERIALIZED\b", sql[i:], re.IGNORECASE)
            if mat_m:
                i = skip_ws_comments(i + mat_m.end())

            if i < n and sql[i] == "(":
                i = SQLParser._skip_balanced_parens(sql, i)
                i = skip_ws_comments(i)

            if i < n and sql[i] == ",":
                i = skip_ws_comments(i + 1)
                continue
            break

        return sql[i:], i

    @staticmethod
    def _skip_balanced_parens(sql: str, start: int) -> int:
        depth = 0
        i = start
        n = len(sql)
        in_str = False
        while i < n:
            ch = sql[i]
            if ch == "'":
                if in_str and i + 1 < n and sql[i + 1] == "'":
                    i += 2
                    continue
                in_str = not in_str
            elif not in_str:
                if ch == "(":
                    depth += 1
                elif ch == ")":
                    depth -= 1
                    if depth == 0:
                        return i + 1
            i += 1
        return i

    @staticmethod
    def _build_positional_index_map(masked_sql: str) -> Dict[int, int]:
        """Maps character offset of each positional %s or ? placeholder to its 0-based index."""
        mapping: Dict[int, int] = {}
        idx = 0
        for m in re.finditer(r"(?<!%)%s|\?", masked_sql):
            mapping[m.start()] = idx
            idx += 1
        return mapping

    @staticmethod
    def _clean_ident(ident: str) -> str:
        cleaned = ident.strip().replace('"', "").replace("`", "")
        if "." in cleaned:
            cleaned = cleaned.split(".")[-1]
        return cleaned.lower()

    @staticmethod
    def extract_isolation_level(sql: str) -> Optional[IsolationLevel]:
        """Extracts IsolationLevel from BEGIN / START TRANSACTION / SET TRANSACTION statements."""
        m = re.search(
            r"ISOLATION\s+LEVEL\s+(READ\s+UNCOMMITTED|READ\s+COMMITTED|REPEATABLE\s+READ|SERIALIZABLE)",
            sql,
            re.IGNORECASE,
        )
        if not m:
            return None
        normalized = " ".join(m.group(1).upper().split())
        for lvl in IsolationLevel:
            if lvl.value == normalized:
                return lvl
        return None

    @staticmethod
    def is_atomic_relative_update(sql: str) -> bool:
        """
        Returns True when an UPDATE modifies columns relative to their own current value
        (e.g., `SET balance = balance + %s` or `SET stock = stock - 1`), rather than writing
        an application-computed constant from a prior SELECT.
        """
        main_sql, _ = SQLParser._strip_comments_and_cte(sql)
        if not main_sql.upper().startswith("UPDATE"):
            return False
        set_match = re.search(r"\bSET\s+(.*?)(?:\bWHERE\b|\bRETURNING\b|;|$)", main_sql, re.IGNORECASE | re.DOTALL)
        if not set_match:
            return False
        assignments = [a.strip() for a in set_match.group(1).split(",") if "=" in a]
        if not assignments:
            return False
        for assign in assignments:
            lhs, rhs = assign.split("=", 1)
            col = SQLParser._clean_ident(lhs)
            # Check if RHS references `col` with +/-/* arithmetic
            if not re.search(rf"\b{re.escape(col)}\b\s*[\+\-\*]", rhs, re.IGNORECASE):
                return False
        return True

    @staticmethod
    def parse_statement(
        sql: str,
        params: Optional[Dict[str, Any]] = None,
    ) -> Tuple[OpType, Optional[str], List[str], List[str]]:
        """
        Parses a SQL string and returns:
        (OpType, table_name, columns, keys)
        """
        cleaned = sql.strip()
        main_sql, main_offset = SQLParser._strip_comments_and_cte(cleaned)
        main_upper = main_sql.upper()

        if main_upper.startswith("BEGIN") or main_upper.startswith("START TRANSACTION"):
            return OpType.BEGIN, None, [], []
        if main_upper.startswith("COMMIT") or main_upper.startswith("END"):
            return OpType.COMMIT, None, [], []
        if main_upper.startswith("ROLLBACK") or main_upper.startswith("ABORT"):
            return OpType.ABORT, None, [], []

        masked_full = SQLParser._mask_string_literals(cleaned)
        pos_map = SQLParser._build_positional_index_map(masked_full)

        is_for_update = bool(re.search(r"\bFOR\s+(?:UPDATE|NO\s+KEY\s+UPDATE|SHARE|KEY\s+SHARE)\b", main_upper))

        if main_upper.startswith("SELECT"):
            op_type = OpType.LOCK if is_for_update else OpType.READ
            table, columns, keys = SQLParser._parse_select(
                cleaned, masked_full, main_offset, params, pos_map
            )
            return op_type, table, columns, keys

        if main_upper.startswith("UPDATE"):
            table, columns, keys = SQLParser._parse_update(
                cleaned, masked_full, main_offset, params, pos_map
            )
            return OpType.WRITE, table, columns, keys

        if main_upper.startswith("INSERT"):
            table, columns, keys = SQLParser._parse_insert(
                cleaned, masked_full, main_offset, params, pos_map
            )
            return OpType.WRITE, table, columns, keys

        if main_upper.startswith("DELETE"):
            table, columns, keys = SQLParser._parse_delete(
                cleaned, masked_full, main_offset, params, pos_map
            )
            return OpType.WRITE, table, columns, keys

        return OpType.READ, None, [], []

    @staticmethod
    def _extract_table_aliases(sql_slice: str) -> Dict[str, str]:
        """Extracts alias -> table mapping from FROM and JOIN clauses."""
        aliases: Dict[str, str] = {}
        pattern = re.compile(
            r"\b(?:FROM|JOIN)\s+([a-zA-Z0-9_.\"`]+)(?:\s+(?:AS\s+)?([a-zA-Z0-9_\"`]+))?",
            re.IGNORECASE,
        )
        for m in pattern.finditer(sql_slice):
            table = SQLParser._clean_ident(m.group(1))
            aliases[table] = table
            raw_alias = m.group(2)
            if raw_alias:
                alias_clean = SQLParser._clean_ident(raw_alias)
                if alias_clean.upper() not in _SQL_KEYWORDS:
                    aliases[alias_clean] = table
        return aliases

    @staticmethod
    def _parse_select(
        full_sql: str,
        masked_full: str,
        main_offset: int,
        params: Optional[Dict[str, Any]],
        pos_map: Dict[int, int],
    ) -> Tuple[Optional[str], List[str], List[str]]:
        masked_main = masked_full[main_offset:]
        main_sql = full_sql[main_offset:]

        table_match = re.search(r"\bFROM\s+([a-zA-Z0-9_.\"`]+)", masked_main, re.IGNORECASE)
        table = SQLParser._clean_ident(table_match.group(1)) if table_match else "unknown"
        alias_map = SQLParser._extract_table_aliases(masked_main)

        cols_match = re.search(r"\bSELECT\s+(.*?)\s+\bFROM\b", main_sql, re.IGNORECASE | re.DOTALL)
        columns: List[str] = []
        if cols_match:
            raw_cols = cols_match.group(1).split(",")
            for c in raw_cols:
                tok = c.strip().split()[-1] if c.strip() else ""
                if tok:
                    columns.append(tok.replace('"', "").replace("`", "").lower())

        keys = SQLParser._extract_where_keys(
            table, full_sql, masked_full, main_offset, params, pos_map, alias_map
        )
        return table, columns, keys

    @staticmethod
    def _parse_update(
        full_sql: str,
        masked_full: str,
        main_offset: int,
        params: Optional[Dict[str, Any]],
        pos_map: Dict[int, int],
    ) -> Tuple[Optional[str], List[str], List[str]]:
        masked_main = masked_full[main_offset:]
        main_sql = full_sql[main_offset:]

        table_match = re.search(
            r"\bUPDATE\s+([a-zA-Z0-9_.\"`]+)(?:\s+(?:AS\s+)?([a-zA-Z0-9_\"`]+))?",
            masked_main,
            re.IGNORECASE,
        )
        table = SQLParser._clean_ident(table_match.group(1)) if table_match else "unknown"
        alias_map = {table: table}
        if table_match and table_match.group(2):
            alias = SQLParser._clean_ident(table_match.group(2))
            if alias.upper() not in _SQL_KEYWORDS:
                alias_map[alias] = table
        alias_map.update(SQLParser._extract_table_aliases(masked_main))

        set_match = re.search(r"\bSET\s+(.*?)(?:\bWHERE\b|\bRETURNING\b|;|$)", main_sql, re.IGNORECASE | re.DOTALL)
        columns: List[str] = []
        if set_match:
            for assign in set_match.group(1).split(","):
                if "=" in assign:
                    lhs = assign.split("=", 1)[0]
                    columns.append(SQLParser._clean_ident(lhs))

        keys = SQLParser._extract_where_keys(
            table, full_sql, masked_full, main_offset, params, pos_map, alias_map
        )
        return table, columns, keys

    @staticmethod
    def _parse_insert(
        full_sql: str,
        masked_full: str,
        main_offset: int,
        params: Optional[Dict[str, Any]],
        pos_map: Dict[int, int],
    ) -> Tuple[Optional[str], List[str], List[str]]:
        masked_main = masked_full[main_offset:]
        main_sql = full_sql[main_offset:]

        table_match = re.search(r"\bINSERT\s+INTO\s+([a-zA-Z0-9_.\"`]+)", masked_main, re.IGNORECASE)
        table = SQLParser._clean_ident(table_match.group(1)) if table_match else "unknown"

        cols_match = re.search(r"\((.*?)\)\s+VALUES\b", main_sql, re.IGNORECASE | re.DOTALL)
        columns: List[str] = []
        if cols_match:
            columns = [SQLParser._clean_ident(c) for c in cols_match.group(1).split(",") if c.strip()]

        keys = [f"{table}:insert"]

        # Parse VALUES (...) tuple for key columns (id, *_id, code)
        values_m = re.search(r"\bVALUES\s*\(", masked_main, re.IGNORECASE)
        if values_m and columns:
            paren_start = main_offset + values_m.end() - 1
            paren_end = SQLParser._skip_balanced_parens(full_sql, paren_start)
            inner_start = paren_start + 1
            inner_sql = full_sql[inner_start : paren_end - 1]
            exprs = SQLParser._split_top_level_csv(inner_sql, inner_start)
            for col, (expr_text, expr_offset) in zip(columns, exprs):
                if col == "id" or col.endswith("_id") or col in ("code", "key"):
                    resolved, ok = SQLParser._resolve_value(
                        expr_text, expr_offset, pos_map, params, col
                    )
                    if ok:
                        keys.append(f"{table}:{col}={resolved}")

        if params and "id" in params and f"{table}:id={params['id']}" not in keys:
            keys.append(f"{table}:{params['id']}")
        return table, columns, keys

    @staticmethod
    def _parse_delete(
        full_sql: str,
        masked_full: str,
        main_offset: int,
        params: Optional[Dict[str, Any]],
        pos_map: Dict[int, int],
    ) -> Tuple[Optional[str], List[str], List[str]]:
        masked_main = masked_full[main_offset:]
        table_match = re.search(r"\bFROM\s+([a-zA-Z0-9_.\"`]+)", masked_main, re.IGNORECASE)
        table = SQLParser._clean_ident(table_match.group(1)) if table_match else "unknown"
        alias_map = SQLParser._extract_table_aliases(masked_main)
        keys = SQLParser._extract_where_keys(
            table, full_sql, masked_full, main_offset, params, pos_map, alias_map
        )
        return table, ["*"], keys

    @staticmethod
    def _split_top_level_csv(text: str, base_offset: int) -> List[Tuple[str, int]]:
        """Splits a comma-separated SQL list outside quotes/parens, keeping exact offsets."""
        items: List[Tuple[str, int]] = []
        depth = 0
        in_str = False
        start = 0
        i = 0
        n = len(text)
        while i < n:
            ch = text[i]
            if ch == "'":
                if in_str and i + 1 < n and text[i + 1] == "'":
                    i += 2
                    continue
                in_str = not in_str
            elif not in_str:
                if ch == "(":
                    depth += 1
                elif ch == ")":
                    depth -= 1
                elif ch == "," and depth == 0:
                    raw = text[start:i]
                    lead = len(raw) - len(raw.lstrip())
                    items.append((raw.strip(), base_offset + start + lead))
                    start = i + 1
            i += 1
        tail = text[start:]
        if tail.strip():
            lead = len(tail) - len(tail.lstrip())
            items.append((tail.strip(), base_offset + start + lead))
        return items

    @staticmethod
    def _resolve_value(
        raw_token: str,
        token_offset: int,
        pos_map: Dict[int, int],
        params: Optional[Dict[str, Any]],
        col_clean: str,
    ) -> Tuple[str, bool]:
        """Resolves a SQL literal or parameter placeholder into a normalized string key value."""
        tok = raw_token.strip()

        # Named psycopg placeholder: %(name)s
        py_named = re.fullmatch(r"%\(([a-zA-Z_][a-zA-Z0-9_]*)\)s", tok)
        if py_named:
            name = py_named.group(1)
            if params and name in params:
                return str(params[name]), True
            return tok, False

        # Named SQLAlchemy/SQLite placeholder: :name
        colon_named = re.fullmatch(r":([a-zA-Z_][a-zA-Z0-9_]*)", tok)
        if colon_named:
            name = colon_named.group(1)
            if params and name in params:
                return str(params[name]), True
            return tok, False

        # Numbered PostgreSQL placeholder: $1, $2
        dollar_num = re.fullmatch(r"\$(\d+)", tok)
        if dollar_num:
            num = int(dollar_num.group(1))
            if params:
                if str(num) in params:
                    return str(params[str(num)]), True
                if f"p_{num - 1}" in params:
                    return str(params[f"p_{num - 1}"]), True
            return tok, False

        # Positional placeholder: %s or ?
        if tok in ("%s", "?"):
            pos_idx = pos_map.get(token_offset)
            if params:
                if pos_idx is not None and f"p_{pos_idx}" in params:
                    return str(params[f"p_{pos_idx}"]), True
                if col_clean in params:
                    return str(params[col_clean]), True
            return tok, False

        # Quoted string literal
        if (tok.startswith("'") and tok.endswith("'")) or (tok.startswith('"') and tok.endswith('"')):
            return tok[1:-1], True

        # Skip column-to-column references (e.g., u.id)
        if "." in tok and not re.fullmatch(r"-?\d+\.\d+", tok):
            return tok, False

        return tok, True

    @staticmethod
    def _extract_where_keys(
        primary_table: str,
        full_sql: str,
        masked_full: str,
        main_offset: int,
        params: Optional[Dict[str, Any]],
        pos_map: Dict[int, int],
        alias_map: Dict[str, str],
    ) -> List[str]:
        keys: List[str] = []
        masked_main = masked_full[main_offset:]
        where_match = re.search(
            r"\bWHERE\s+(.*?)(?:\bFOR\s+(?:UPDATE|NO\s+KEY\s+UPDATE|SHARE|KEY\s+SHARE)\b|\bORDER\s+BY\b|\bLIMIT\b|\bGROUP\s+BY\b|\bRETURNING\b|;|$)",
            masked_main,
            re.IGNORECASE | re.DOTALL,
        )
        if where_match:
            clause_start = main_offset + where_match.start(1)
            clause_end = main_offset + where_match.end(1)
            actual_clause = full_sql[clause_start:clause_end]

            pred_pattern = re.compile(
                r'([a-zA-Z_"`][a-zA-Z0-9_"`]*(?:\.[a-zA-Z_"`][a-zA-Z0-9_"`]*)?)\s*=\s*'
                r"(%\([a-zA-Z_][a-zA-Z0-9_]*\)s|%s|\?|\$\d+|:[a-zA-Z_][a-zA-Z0-9_]*|'[^']*'|\"[^\"]*\"|-?\d+(?:\.\d+)?|[a-zA-Z_][a-zA-Z0-9_.]*)"
            )
            for m in pred_pattern.finditer(actual_clause):
                raw_lhs = m.group(1).replace('"', "").replace("`", "")
                raw_rhs = m.group(2)
                rhs_offset = clause_start + m.start(2)

                if "." in raw_lhs:
                    alias, col = raw_lhs.split(".", 1)
                    target_table = alias_map.get(alias.lower(), primary_table)
                    col_clean = col.lower()
                else:
                    target_table = primary_table
                    col_clean = raw_lhs.lower()

                resolved, ok = SQLParser._resolve_value(
                    raw_rhs, rhs_offset, pos_map, params, col_clean
                )
                if ok:
                    key = f"{target_table}:{col_clean}={resolved}"
                    if key not in keys:
                        keys.append(key)

        if not keys:
            keys.append(f"{primary_table}:*")
        return keys
