"""Request-local timings and genuine provider progress; never logs prompts."""
from contextvars import ContextVar
from contextlib import contextmanager
from time import perf_counter

sink = ContextVar('event_sink', default=None)
timings = ContextVar('request_timings', default=None)

def emit(kind, **values):
    callback = sink.get()
    if callback:
        callback({'type': kind, **values})

@contextmanager
def stage(name):
    start = perf_counter()
    emit('progress', stage=name)
    try:
        yield
    finally:
        elapsed = round((perf_counter() - start) * 1000, 2)
        current = timings.get()
        if current is not None:
            current[name] = current.get(name, 0) + elapsed



def timed(name):
    from functools import wraps
    def decorate(function):
        @wraps(function)
        def wrapped(*args, **kwargs):
            with stage(name):
                return function(*args, **kwargs)
        return wrapped
    return decorate
