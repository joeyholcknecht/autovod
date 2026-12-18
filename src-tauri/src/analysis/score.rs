// Layout coordinates relative to the central 320 pixels of the 1280-wide HUD.
use super::{glyphs::GLYPHS, Reading};
fn pixel(p: &[u8], x: usize, y: usize) -> u8 {
    p[y * 1280 + 480 + x]
}
fn number(p: &[u8], offset: usize) -> Option<u16> {
    let mut start = None;
    let mut digits = 0;
    let mut value = 0;
    for x in offset + 61..offset + 116 {
        let ink = (58..82).any(|y| pixel(p, x, y) > 130);
        if ink {
            start.get_or_insert(x);
            continue;
        }
        let Some(left) = start.take() else { continue };
        let width = x - left;
        if !(5..=15).contains(&width) || digits == 3 {
            return None;
        }
        let mut rows = [0u16; 24];
        for (r, row) in rows.iter_mut().enumerate() {
            for col in 0..12 {
                let sample = left + (2 * col + 1) * width / 24;
                *row = *row * 2 + u16::from(pixel(p, sample, r + 58) > 130);
            }
        }
        let mut scores = [(0u32, 0u16); 10];
        for (i, g) in GLYPHS.iter().enumerate() {
            let distance = g.iter().zip(rows).map(|(a, b)| (a ^ b).count_ones()).sum();
            scores[i] = (distance, i as u16);
        }
        scores.sort_unstable();
        let (distance, digit) = scores[0];
        if distance > 53 || scores[1].0 < distance + 6 || (digit == 1) != (width <= 8) {
            return None;
        }
        if digits > 0 && value == 0 {
            return None;
        }
        value = value * 10 + digit;
        digits += 1;
    }
    (start.is_none() && digits > 0).then_some(value)
}
fn bright(p: &[u8], xs: std::ops::Range<usize>, ys: std::ops::Range<usize>, min: u8) -> usize {
    ys.map(|y| xs.clone().filter(|&x| pixel(p, x, y) > min).count())
        .sum()
}
pub(super) fn read(p: &[u8], t: usize) -> Option<(u8, Reading)> {
    // Require header text and the two dark score wells before reading digits.
    if !(55..=420).contains(&bright(p, 135..186, 17..30, 110))
        || [62, 206]
            .iter()
            .any(|x| bright(p, *x..*x + 52, 38..53, 95) > 40)
    {
        return None;
    }
    let left = number(p, 0)?;
    let right = number(p, 144)?;
    let map = 1 + [67, 78, 90, 101, 218, 230, 241, 252]
        .iter()
        .filter(|&&x| bright(p, x - 2..x + 3, 20..25, 175) >= 20)
        .count() as u8;
    if map > 7 {
        return None;
    }
    // Round footer ("lives remaining"), hill timer, or empty objective strip.
    let footer = bright(p, 110..210, 135..151, 115);
    let objective = bright(p, 121..200, 72..98, 105);
    let mode = if footer > 100 && left < 10 && right < 10 {
        3
    } else if objective < 14 {
        5
    } else if objective > 120 {
        4
    } else {
        2
    };
    Some((
        mode,
        Reading {
            t,
            left,
            right,
            map,
            arena: None,
            clock: None,
            contested: false,
            owner: None,
            pos_l: vec![],
            pos_r: vec![],
            colors: None,
            alive_l: None,
            alive_r: None,
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_digits_and_series_markers_only_with_header() {
        let mut p = vec![0; 1280 * 180];
        for x in [78, 101] {
            for y in 20..25 {
                for col in x - 2..x + 3 {
                    p[y * 1280 + 480 + col] = 255
                }
            }
        }
        for (x, digit) in [(75, 2), (90, 5), (226, 0)] {
            for (y, row) in GLYPHS[digit].iter().enumerate() {
                for col in 0..12 {
                    if row & (1 << (11 - col)) != 0 {
                        p[(58 + y) * 1280 + 480 + x + col] = 230
                    }
                }
            }
        }
        assert!(read(&p, 0).is_none());
        for y in 17..22 {
            for x in 135..165 {
                p[y * 1280 + 480 + x] = 220
            }
        }
        let (_, r) = read(&p, 9).unwrap();
        assert_eq!((r.t, r.left, r.right, r.map), (9, 25, 0, 3));
    }
}
