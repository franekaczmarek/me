"""The ecosystem's apps. Each app is a package with a `routers()` function and, when other apps
may use it, a `public.py` contract: an app imports another app only through that module."""
