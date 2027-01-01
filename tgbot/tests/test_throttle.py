from middlewares.throttle import ThrottlingMiddleware


class FakeUser:
    def __init__(self, uid: int):
        self.id = uid


class FakeMessage:
    def __init__(self, uid: int):
        self.from_user = FakeUser(uid)


async def test_first_passes_then_throttled():
    mw = ThrottlingMiddleware(interval=60)
    calls = []

    async def handler(event, data):
        calls.append(event)

    await mw(handler, FakeMessage(1), {})
    await mw(handler, FakeMessage(1), {})
    assert len(calls) == 1


async def test_different_users_independent():
    mw = ThrottlingMiddleware(interval=60)
    calls = []

    async def handler(event, data):
        calls.append(event)

    await mw(handler, FakeMessage(1), {})
    await mw(handler, FakeMessage(2), {})
    assert len(calls) == 2
