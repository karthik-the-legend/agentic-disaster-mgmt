# streamlit_app.py — project root entry point for Streamlit Cloud
# This just imports and runs the real dashboard

import runpy
runpy.run_path("ui/dashboard.py", run_name="__main__")