//! A late-bound automation object. `com.rs` implements it for the real engine, the tests with a fake.

#[derive(Clone, Debug, PartialEq)]
pub enum Var<O> {
    Empty,
    Null,
    /// An optional argument that is left out.
    Missing,
    Bool(bool),
    I4(i32),
    R4(f32),
    R8(f64),
    /// Days since 30.12.1899.
    Date(f64),
    /// Ten thousandths.
    Cy(i64),
    Str(String),
    Bytes(Vec<u8>),
    Object(O),
}

/// Errors are the messages of the engine.
pub trait Object: Clone {
    /// A property, also one with arguments such as `Item`.
    fn get(&self, name: &str, args: &[Var<Self>]) -> Result<Var<Self>, String>;
    fn put(&self, name: &str, value: Var<Self>) -> Result<(), String>;
    fn call(&self, name: &str, args: &[Var<Self>]) -> Result<Var<Self>, String>;

    fn object(&self, name: &str, args: &[Var<Self>]) -> Result<Self, String> {
        expect_object(name, self.get(name, args)?)
    }

    fn make(&self, name: &str, args: &[Var<Self>]) -> Result<Self, String> {
        expect_object(name, self.call(name, args)?)
    }
}

fn expect_object<O>(name: &str, value: Var<O>) -> Result<O, String> {
    match value {
        Var::Object(object) => Ok(object),
        _ => Err(format!("{name} returned no object")),
    }
}
