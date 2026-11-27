from contextlib import ExitStack
from functools import partial


def _observe(stack, instance, name, observer):
    """Wrap an instance method for this call, restoring even an existing override."""
    method = getattr(instance, name, None)
    attributes = getattr(instance, "__dict__", None)
    if not callable(method) or not isinstance(attributes, dict):
        return
    if name in attributes:
        stack.callback(attributes.__setitem__, name, attributes[name])
    else:
        stack.callback(attributes.pop, name, None)
    attributes[name] = partial(observer, method)


def _count_items(result, index):
    try:
        return len(result[index])
    except (IndexError, KeyError, TypeError):
        return None


def transcribe_with_progress(model, audio, report):
    """Observe one transcription on the server's exclusively held model."""
    transcriber = getattr(model, "transcriber", None)
    primary_pass = True
    watching_windows = False
    total = None

    def layout(method, *args, **kwargs):
        nonlocal total
        result = method(*args, **kwargs)
        if watching_windows:
            # Dettato's actual start offsets include its tuning adjustment and context padding.
            total = _count_items(result, 3)
            if total:
                report("Finding notes", 0, total)
        return result

    def windows(method, *args, **kwargs):
        nonlocal primary_pass, watching_windows, total
        if not primary_pass:
            yield from method(*args, **kwargs)
            return
        primary_pass = False
        watching_windows = True
        report("Finding notes")
        completed = 0
        try:
            for batch in method(*args, **kwargs):
                yield batch
                # Resuming here means Dettato consumed the batch. Count real starts only.
                if total:
                    count = _count_items(batch, 0)
                    if count is None or completed + count > total:
                        total = None
                        report("Finding notes")
                    else:
                        completed += count
                        report("Finding notes", completed, total)
        finally:
            watching_windows = False

    def stage(label, method, *args, **kwargs):
        nonlocal primary_pass
        primary_pass = False
        report(label)
        return method(*args, **kwargs)

    report("Analyzing audio")
    with ExitStack() as stack:
        _observe(stack, transcriber, "windows", windows)
        _observe(stack, transcriber, "_layout", layout)
        for component, method, label in [
            ("repairer", "from_run", "Refining notes"),
            ("grouper", "group", "Identifying instruments"),
            ("drums", "transcribe", "Detecting drums"),
        ]:
            _observe(stack, getattr(model, component, None), method, partial(stage, label))
        return model.transcribe(audio.samples, rate=audio.rate)
