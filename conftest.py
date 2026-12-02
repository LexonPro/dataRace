import importlib.util
import sys
from pathlib import Path

# Add project root to sys.path
project_dir = Path(__file__).resolve().parent
parent_dir = project_dir.parent
if str(parent_dir) not in sys.path:
    sys.path.insert(0, str(parent_dir))

# Support running directly from a clone whose directory is not named `datarace`
if importlib.util.find_spec("datarace") is None:
    spec = importlib.util.spec_from_file_location(
        "datarace",
        project_dir / "__init__.py",
        submodule_search_locations=[str(project_dir)],
    )
    if spec and spec.loader:
        pkg = importlib.util.module_from_spec(spec)
        sys.modules["datarace"] = pkg
        spec.loader.exec_module(pkg)
