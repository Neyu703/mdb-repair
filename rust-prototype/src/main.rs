fn main() {
    let path = std::env::args().nth(1).expect("path");
    let start = std::time::Instant::now();
    let totals = mdb_core_prototype::scan(std::fs::read(path).expect("read")).expect("scan");
    println!("native ms={} rows={}", start.elapsed().as_millis(), totals.rows);
}
