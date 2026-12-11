import asyncio
from collections import defaultdict

from fastapi import WebSocket, WebSocketDisconnect

from .auth import access_cookie, authenticate, origin
from .db import Session

channels: dict[str, set[tuple[asyncio.AbstractEventLoop, asyncio.Queue]]] = defaultdict(set)

def announce(workspace: str):
    def notify(queue):
        if queue.empty():
            queue.put_nowait(True)

    for loop, queue in tuple(channels.get(workspace, ())):
        loop.call_soon_threadsafe(notify, queue)

async def live(socket: WebSocket):
    if socket.headers.get("origin") != origin:
        await socket.close(code=1008)
        return
    token = socket.cookies.get(access_cookie)
    def membership():
        with Session() as db:
            return authenticate(db, token)

    try:
        async with asyncio.timeout(1):
            member = await asyncio.to_thread(membership)
    except TimeoutError:
        member = None
    if not member:
        await socket.close(code=1008)
        return
    queue: asyncio.Queue = asyncio.Queue(maxsize=1)
    workspace = member.workspace_id
    listener = (asyncio.get_running_loop(), queue)
    channels[workspace].add(listener)
    await socket.accept()
    async def events():
        while True:
            try:
                await asyncio.wait_for(queue.get(), 15)
                change = True
            except TimeoutError:
                change = False
            if not await asyncio.to_thread(membership):
                await socket.close(code=1008)
                return
            await socket.send_json({"type": "changed" if change else "heartbeat"})

    async def disconnected():
        while True:
            await socket.receive_text()

    tasks = [asyncio.create_task(events()), asyncio.create_task(disconnected())]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    except WebSocketDisconnect:
        pass
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        channels[workspace].discard(listener)
        if not channels[workspace]:
            del channels[workspace]
