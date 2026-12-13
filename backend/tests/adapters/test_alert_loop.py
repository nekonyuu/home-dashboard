import asyncio

from app.adapters.inbound.alerts import AlertLoop


class Evaluate:
    def __init__(self, outcomes):
        self.outcomes = list(outcomes)
        self.calls = 0

    async def run(self):
        self.calls += 1
        item = self.outcomes.pop(0) if self.outcomes else None
        if isinstance(item, BaseException):
            raise item


async def test_loop_evaluates_repeatedly_and_survives_errors():
    evaluate = Evaluate([RuntimeError("boum"), None, RuntimeError("encore")])
    ticks = []
    done = asyncio.Event()

    async def sleep(seconds):
        ticks.append(seconds)
        if evaluate.calls >= 4:
            done.set()
        await asyncio.sleep(0)

    loop = AlertLoop(evaluate, interval=60, sleep=sleep)
    task = loop.start()
    await asyncio.wait_for(done.wait(), 1)
    assert not task.done()  # les erreurs n'ont pas tué la boucle
    await loop.stop()
    assert evaluate.calls >= 4 and set(ticks) == {60}


async def test_stop_is_idempotent_and_start_does_not_double():
    loop = AlertLoop(Evaluate([]), interval=60, sleep=lambda _: asyncio.sleep(3600))
    first = loop.start()
    assert loop.start() is first
    await loop.stop()
    await loop.stop()
    assert first.cancelled() or first.done()
