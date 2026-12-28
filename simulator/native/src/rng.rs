// SPDX-License-Identifier: AGPL-3.0-or-later
// JP Shuntaisai port of mee1080/umasim c4a32d5. See ../README.md.
// Match Kotlin Random(Int) (XorWow), including the warm-up and bounded draws.
// Independent per career. One-element weighted choices still consume a draw.
pub struct Rng {
    words: [u32; 5],
    add: u32,
    pub draws: u32,
}
impl Rng {
    pub fn new(seed: u32) -> Self {
        let hi = ((seed as i32) >> 31) as u32;
        let mut r = Self {
            words: [seed, hi, 0, 0, !seed],
            add: (seed << 10) ^ (hi >> 4),
            draws: 0,
        };
        for _ in 0..64 {
            r.next();
        }
        r.draws = 0;
        r
    }
    fn next(&mut self) -> u32 {
        let [x, y, z, w, v] = self.words;
        let t = x ^ (x >> 2);
        let n = t ^ (t << 1) ^ v ^ (v << 4);
        self.words = [y, z, w, v, n];
        self.draws += 1;
        self.add = self.add.wrapping_add(362437);
        n.wrapping_add(self.add)
    }
    pub fn idx(&mut self, n: usize) -> usize {
        assert!(n > 0);
        if n.is_power_of_two() {
            return ((self.next() as u64) >> (32 - n.trailing_zeros())) as usize;
        }
        loop {
            let v = (self.next() >> 1) as usize;
            let m = v % n;
            if v - m + n - 1 <= i32::MAX as usize {
                return m;
            }
        }
    }
    pub fn unit(&mut self) -> f64 {
        (((self.next() >> 6) as u64) << 27 | (self.next() >> 5) as u64) as f64 / 9007199254740992.0
    }
    pub fn shuffle<T>(&mut self, a: &mut [T]) {
        for i in (1..a.len()).rev() {
            let j = self.idx(i + 1);
            a.swap(i, j);
        }
    }
    pub fn pick(&mut self, w: &[i32]) -> usize {
        let mut v = self.idx(w.iter().sum::<i32>() as usize) as i32;
        for (i, p) in w.iter().enumerate() {
            v -= p;
            if v < 0 {
                return i;
            }
        }
        unreachable!()
    }
}
