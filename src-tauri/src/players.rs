// 10 x 12 binary masks of the broadcast slot digits at normalized 1080p.
// These are digit shapes only. A selected player has reversed contrast.
const DIGITS: [u128; 8] = [
    0x180601806018060180601b0781c060,
    0x7f1fc06030180e0301c0601c87e0f0,
    0x1f1fc60180600f03c1c0601807f0f8,
    0x300c07f9fe318cc360f83c0f0380e0,
    0x1f0fc70180601c03f07c0300c3f0fc,
    0x3c1f86618c6319c7f0fc060383c0e0,
    0x60180e0301c060180e0301c07f9fe,
    0x1f0fe338c63b87c1e0fc318ce3f878,
];
const MASK: u128 = (1 << 120) - 1;

pub fn locate(gray: &[u8]) -> Vec<[u16; 3]> {
    scan(gray, None)
}

pub fn scan(gray: &[u8], mut partial: Option<&mut Vec<[u16; 3]>>) -> Vec<[u16; 3]> {
    let mut hits = Vec::new();
    let mut columns = [0u128; 576];
    for (y, row) in gray
        .as_chunks::<576>()
        .0
        .iter()
        .enumerate()
        .skip(34)
        .take(300)
    {
        let mut bits = 0u16;
        for (x, &v) in row.iter().enumerate().rev() {
            bits = (bits << 1 | u16::from(v >= 135)) & 1023;
            let col = &mut columns[x];
            *col = (*col >> 10) | ((bits as u128) << 110);
            if y < 46 || !(55..552).contains(&x) {
                continue;
            }
            let count = col.count_ones();
            let inverse = count > 70 || (count >= 55 && gray[(y - 12) * 576 + x + 4] >= 160);
            let pattern = if inverse { !*col & MASK } else { *col };
            if !(22..=72).contains(&pattern.count_ones()) {
                continue;
            }
            let mut best = (99, 0);
            let mut second = 99;
            for (i, digit) in DIGITS.iter().enumerate() {
                let error = (digit ^ pattern).count_ones();
                if error < best.0 {
                    second = best.0;
                    best = (error, i);
                } else {
                    second = second.min(error);
                }
            }
            let strict = best.0 <= if best.1 == 0 { 7 } else { 10 } && second >= best.0 + 5;
            if !strict && (partial.is_none() || best.0 > 14 || second < best.0 + 4) {
                continue;
            }
            let border = [y - 12, y + 1]
                .iter()
                .flat_map(|j| &gray[j * 576 + x..j * 576 + x + 10])
                .filter(|&&v| (v >= 135) != inverse)
                .count();
            // A dead slot retains its digit next to a dense white skull.
            let bright = (y - 3..=y + 4)
                .flat_map(|j| &gray[j * 576 + x - 23..j * 576 + x - 11])
                .filter(|&&v| v > 155)
                .count();
            if strict && border <= 3 && bright < 70 {
                hits.push((best.0, best.1, x, y));
            } else if let Some(list) = partial
                .as_deref_mut()
                .filter(|_| border <= 9 && bright < 60)
            {
                list.push([(best.1 + 1) as u16, (x - 18) as u16, (y + 6) as u16]);
            }
        }
    }
    hits.sort_unstable();
    let mut out = vec![];
    let mut seen = [false; 8];
    for (idx, &(err, id, x, y)) in hits.iter().enumerate() {
        if seen[id] {
            continue;
        }
        seen[id] = true;
        if hits.iter().skip(idx + 1).any(|&(e, k, u, v)| {
            k == id && e <= err + 3 && (x.abs_diff(u) > 5 || y.abs_diff(v) > 5)
        }) {
            continue;
        }
        // Number sits above and to the right of the corresponding arrow.
        out.push([(id + 1) as u16, (x - 18) as u16, (y + 6) as u16]);
    }
    out
}

// In S&D the HUD places the carrier digit above a two-ring bomb badge,
// further from its center than a normal player arrow. Probe only near
// readable digits. Never assign a slot based on the badge alone.
pub fn align_carrier(gray: &[u8], hits: &mut [[u16; 3]]) -> Option<u16> {
    const AXES: [(i32, i32); 16] = [
        (100, 0),
        (92, 38),
        (71, 71),
        (38, 92),
        (0, 100),
        (-38, 92),
        (-71, 71),
        (-92, 38),
        (-100, 0),
        (-92, -38),
        (-71, -71),
        (-38, -92),
        (0, -100),
        (38, -92),
        (71, -71),
        (92, -38),
    ];
    let mut best = None;
    for (index, &[_, x, y]) in hits.iter().enumerate() {
        for cy in i32::from(y) + 11..=i32::from(y) + 15 {
            for cx in i32::from(x) - 8..=i32::from(x) - 3 {
                if !(21..555).contains(&cx) || !(21..339).contains(&cy) {
                    continue;
                }
                let center = gray[(cy * 576 + cx) as usize] as i32;
                let mut votes = 0;
                let mut strength = 0;
                for (dx, dy) in AXES {
                    let at = |r: i32| {
                        let x = cx + (dx * r + dx.signum() * 50) / 100;
                        let y = cy + (dy * r + dy.signum() * 50) / 100;
                        gray[(y * 576 + x) as usize] as i32
                    };
                    let inner = at(10);
                    let gap = at(14);
                    let outer = at(16).max(at(17));
                    if (inner - center).abs() > 48
                        && inner > gap + 22
                        && outer > gap + 10
                        && outer > at(19) + 20
                    {
                        votes += 1;
                        strength += inner - gap;
                    }
                }
                if votes >= 10 && best.is_none_or(|(v, s, _, _, _)| (votes, strength) > (v, s)) {
                    best = Some((votes, strength, index, cx, cy));
                }
            }
        }
    }
    best.map(|(_, _, i, x, y)| {
        hits[i][1] = x as u16;
        hits[i][2] = y as u16;
        hits[i][0]
    })
}

// A crowded digit gets a second chance only between two close, independently
// read positions. Never use another recovered point as an anchor.
pub fn recover(frames: &mut [Vec<[u16; 3]>], partial: &[Vec<[u16; 3]>]) {
    let near = |a: &[u16; 3], b: &[u16; 3]| {
        a[0] == b[0]
            && (i32::from(a[1]) - i32::from(b[1])).pow(2)
                + (i32::from(a[2]) - i32::from(b[2])).pow(2)
                <= 36 * 36
    };
    let mut found = Vec::new();
    for (i, window) in frames.windows(3).enumerate() {
        for candidate in &partial[i + 1] {
            if window[1].iter().any(|h| h[0] == candidate[0])
                || !window[0].iter().any(|h| near(h, candidate))
                || !window[2].iter().any(|h| near(h, candidate))
            {
                continue;
            }
            if partial[i + 1].iter().any(|h| {
                h[0] == candidate[0]
                    && (h[1].abs_diff(candidate[1]) > 4 || h[2].abs_diff(candidate[2]) > 4)
                    && window[0].iter().any(|a| near(a, h))
                    && window[2].iter().any(|a| near(a, h))
            }) {
                continue;
            }
            found.push((i + 1, *candidate));
        }
    }
    for (i, hit) in found {
        if !frames[i].iter().any(|h| h[0] == hit[0]) {
            frames[i].push(hit);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn crowded_digits_need_two_independent_neighbors() {
        let mut frames = vec![vec![[1, 100, 50]], vec![], vec![[1, 120, 60]]];
        let mut candidates = vec![vec![], vec![[1, 106, 58], [1, 122, 59]], vec![]];
        recover(&mut frames, &candidates);
        assert!(frames[1].is_empty());
        candidates[1].pop();
        recover(&mut frames, &candidates);
        assert_eq!(frames[1], vec![[1, 106, 58]]);
    }
    #[test]
    fn matches_badge_only_next_to_an_existing_digit() {
        let mut gray = vec![0; 576 * 360];
        let mut hits = [[4, 105, 87], [3, 200, 100]];
        assert_eq!(align_carrier(&gray, &mut hits), None);
        for y in 80i32..121 {
            for x in 80i32..121 {
                let r = (x - 100).pow(2) + (y - 100).pow(2);
                if (64..=144).contains(&r) || (225..=324).contains(&r) {
                    gray[(y * 576 + x) as usize] = 240;
                }
            }
        }
        assert_eq!(align_carrier(&gray, &mut hits), Some(4));
        assert!(hits[0][1].abs_diff(100) <= 2 && hits[0][2].abs_diff(100) <= 2);
        assert_eq!(hits[1], [3, 200, 100]);
    }
    #[test]
    fn reads_slot_digits_but_rejects_duplicates_and_skulls() {
        let mut frame = vec![0; 576 * 360];
        let paint = |frame: &mut [u8], x: usize, digit: u128| {
            for k in 0..120 {
                if digit & (1 << k) != 0 {
                    frame[(100 + k / 10) * 576 + x + k % 10] = 240;
                }
            }
        };
        for (i, d) in DIGITS.iter().enumerate() {
            paint(&mut frame, 90 + i * 60, *d);
        }
        assert_eq!(locate(&frame).len(), 8);
        paint(&mut frame, 65, DIGITS[0]);
        for row in 108..116 {
            frame[row * 576 + 127..row * 576 + 139].fill(255);
        }
        assert!(locate(&frame).iter().all(|p| p[0] > 2));
    }
}
