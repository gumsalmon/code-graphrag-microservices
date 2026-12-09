"""Delegate to the unchanged P02 probe after checking the new database is empty."""
import argparse
import importlib.util
from pathlib import Path
import time

spec = importlib.util.spec_from_file_location('reviewed_core', '/probe-core.py')
core = importlib.util.module_from_spec(spec)
spec.loader.exec_module(core)

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['extract', 'graph'])
    parser.add_argument('--snapshot', choices=['baseline', 'mutated'], required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    try:
        if args.action == 'graph':
            from neo4j import GraphDatabase
            with GraphDatabase.driver('bolt://database:7687', auth=None) as driver:
                for attempt in range(90):
                    try:
                        core.database_ready(driver)
                        break
                    except Exception:
                        if attempt == 89:
                            raise
                        time.sleep(1)
                with driver.session(database='neo4j') as session:
                    assert session.run('MATCH(n) RETURN count(n) AS count').single()['count'] == 0
            core.save(args.output, 'fresh-database.json', {'empty_before_first_import': True, 'database': 'neo4j'})
        (core.extract if args.action == 'extract' else core.graph_check)(args.snapshot, args.output)
    except Exception as error:
        core.save(args.output, 'failure.json', {'type': type(error).__name__, 'message': str(error)})
        raise
