//! Short-lived, private-interface signaling only. The frontend seals each
//! description with a per-invitation key that never crosses this socket.
use crate::{err, room_lan_address, Res};
use std::{
    io::{self, Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, State};

const MAX: usize = 90_000;
const MAGIC: &[u8; 8] = b"AVROOM01";
type Active = Arc<Mutex<Option<String>>>;
#[derive(Default)]
pub struct Lobby(Active);

fn limits(s: &TcpStream) -> io::Result<()> {
    s.set_read_timeout(Some(Duration::from_secs(3)))?;
    s.set_write_timeout(Some(Duration::from_secs(3)))
}
fn send(s: &mut TcpStream, data: &str) -> io::Result<()> {
    if data.len() > MAX {
        return Err(io::ErrorKind::InvalidData.into());
    }
    s.write_all(&(data.len() as u32).to_be_bytes())?;
    s.write_all(data.as_bytes())
}
fn read(s: &mut TcpStream) -> io::Result<String> {
    let mut len = [0; 4];
    s.read_exact(&mut len)?;
    let n = u32::from_be_bytes(len) as usize;
    if n > MAX {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut data = vec![0; n];
    let start = Instant::now();
    for chunk in data.chunks_mut(1024) {
        if start.elapsed() > Duration::from_secs(5) {
            return Err(io::ErrorKind::TimedOut.into());
        }
        s.read_exact(chunk)?;
    }
    String::from_utf8(data).map_err(|_| io::ErrorKind::InvalidData.into())
}
fn serve(mut s: TcpStream, offer: &str) -> io::Result<String> {
    limits(&s)?;
    let mut magic = [0; 8];
    s.read_exact(&mut magic)?;
    if &magic != MAGIC {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let answer = read(&mut s)?;
    if answer.is_empty() {
        send(&mut s, offer)?;
    } else {
        send(&mut s, "ok")?;
    }
    Ok(answer)
}

#[tauri::command]
pub fn lobby_start(
    state: State<'_, Lobby>,
    id: String,
    offer: String,
    channel: Channel<String>,
) -> Res<u16> {
    let ip = room_lan_address()?.parse::<Ipv4Addr>().map_err(err)?;
    if offer.len() > MAX || offer.is_empty() || id.len() != 36 {
        return Err("Invalid invitation".into());
    }
    let listener = TcpListener::bind((ip, 0)).map_err(err)?;
    listener.set_nonblocking(true).map_err(err)?;
    let port = listener.local_addr().map_err(err)?.port();
    let active = state.0.clone();
    *active.lock().map_err(err)? = Some(id.clone());
    std::thread::spawn(move || {
        let start = Instant::now();
        while active.lock().is_ok_and(|a| a.as_ref() == Some(&id)) {
            if start.elapsed() > Duration::from_secs(180) {
                let _ = channel.send(String::new());
                break;
            }
            if let Ok((s, SocketAddr::V4(addr))) = listener.accept() {
                if addr.ip().is_private() {
                    if let Ok(answer) = serve(s, &offer) {
                        if !answer.is_empty() && channel.send(answer).is_err() {
                            break;
                        }
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(65));
        }
    });
    Ok(port)
}

#[tauri::command]
pub fn lobby_stop(state: State<'_, Lobby>, id: String) -> Res<()> {
    let mut active = state.0.lock().map_err(err)?;
    if active.as_ref() == Some(&id) {
        *active = None
    }
    Ok(())
}

#[tauri::command]
pub async fn lobby_exchange(ip: Ipv4Addr, port: u16, answer: String) -> Res<String> {
    if !ip.is_private() || port < 1024 || answer.len() > MAX {
        return Err("Invalid room address".into());
    }
    tauri::async_runtime::spawn_blocking(move||{
        let addr=SocketAddr::from((ip,port));
        let mut s=TcpStream::connect_timeout(&addr,Duration::from_secs(5)).map_err(|_|"Cannot reach the organizer. Use the same trusted LAN and a fresh code. Check whether guest Wi-Fi or the host firewall blocks direct connections.")?;
        limits(&s).map_err(err)?;
        s.write_all(MAGIC).map_err(err)?;
        send(&mut s,&answer).map_err(err)?;
        read(&mut s).map_err(err)
    }).await.map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exchange_is_bounded() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (mut server, _) = listener.accept().unwrap();
        send(&mut client, "encrypted offer").unwrap();
        assert_eq!(read(&mut server).unwrap(), "encrypted offer");
        client.write_all(&u32::MAX.to_be_bytes()).unwrap();
        assert!(read(&mut server).is_err());
    }
}
