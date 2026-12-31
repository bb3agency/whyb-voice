"""Routes our call loop calls during a call, under `/v1/worker`.

`voice_routes.py` opens and reports a call, and `engine_actions.py` serves the in-call actions
(opt-out, call-back, call-back cancel, hand-over and a client's own actions). Both authenticate
before anything is parsed, and the writes they lead to live in `in_call_tools.py`.
"""
