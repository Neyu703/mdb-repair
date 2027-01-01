//! `Object` over COM automation (`IDispatch`), the only unsafe code of the program.
#![allow(unsafe_code)]

use std::cell::RefCell;
use std::collections::HashMap;
use std::mem::ManuallyDrop;
use std::rc::Rc;

use windows::core::{BSTR, GUID, HRESULT, PCWSTR};
use windows::Win32::Foundation::{SysAllocStringLen, DISP_E_EXCEPTION, DISP_E_PARAMNOTFOUND, VARIANT_BOOL};
use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
use windows::Win32::System::Com::{
    CLSIDFromProgID, CoCreateInstance, CoInitializeEx, IDispatch, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CY,
    DISPATCH_FLAGS, DISPATCH_METHOD, DISPATCH_PROPERTYGET, DISPATCH_PROPERTYPUT, DISPPARAMS, EXCEPINFO,
};
use windows::Win32::System::Console::{
    GetConsoleMode, GetStdHandle, SetConsoleMode, ENABLE_ECHO_INPUT, STD_INPUT_HANDLE,
};
use windows::Win32::System::Ole::{SafeArrayAccessData, SafeArrayCreateVector, SafeArrayUnaccessData};
use windows::Win32::System::Variant::{
    VariantClear, VARENUM, VARIANT, VT_ARRAY, VT_BOOL, VT_BSTR, VT_CY, VT_DATE, VT_DISPATCH, VT_EMPTY, VT_ERROR, VT_I2,
    VT_I4, VT_NULL, VT_R4, VT_R8, VT_UI1,
};

use crate::object::{Object, Var};

const LOCALE_USER_DEFAULT: u32 = 0x0400;
const DISPID_PROPERTYPUT: i32 = -3;

#[derive(Clone)]
pub struct ComObject {
    dispatch: IDispatch,
    /// Looking a name up costs a call into the engine, and rows use the same few names.
    ids: Rc<RefCell<HashMap<String, i32>>>,
}

fn message(error: &windows::core::Error) -> String {
    format!("{} (0x{:08X})", error.message(), error.code().0)
}

/// Creates the automation object registered under `program_id`, such as `DAO.DBEngine.120`.
pub fn create(program_id: &str) -> Result<ComObject, String> {
    let wide: Vec<u16> = program_id.encode_utf16().chain([0]).collect();
    // SAFETY: plain COM start-up with a terminated string; a second initialisation is harmless
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let class = CLSIDFromProgID(PCWSTR(wide.as_ptr())).map_err(|error| message(&error))?;
        let dispatch = CoCreateInstance(&class, None, CLSCTX_INPROC_SERVER).map_err(|error| message(&error))?;
        Ok(ComObject::new(dispatch))
    }
}

/// Bytes free for the user in the folder, if Windows tells.
pub fn free_space(folder: &str) -> Option<u64> {
    let wide: Vec<u16> = folder.encode_utf16().chain([0]).collect();
    let mut free = 0;
    // SAFETY: a terminated path and one place for the answer
    unsafe { GetDiskFreeSpaceExW(PCWSTR(wide.as_ptr()), Some(&mut free), None, None) }.ok()?;
    Some(free)
}

/// A line from the console without showing what is typed.
pub fn hidden_line() -> String {
    let mut line = String::new();
    // SAFETY: the mode of the own console is read and put back
    unsafe {
        let console = GetStdHandle(STD_INPUT_HANDLE).ok();
        let mut mode = Default::default();
        let quiet = console.filter(|console| GetConsoleMode(*console, &mut mode).is_ok());
        if let Some(console) = quiet {
            let _ = SetConsoleMode(console, mode & !ENABLE_ECHO_INPUT);
        }
        let _ = std::io::stdin().read_line(&mut line);
        if let Some(console) = quiet {
            let _ = SetConsoleMode(console, mode);
            println!();
        }
    }
    line.trim_end_matches(['\r', '\n']).to_owned()
}

/// The array handed to the called object. It is cleared exactly as the object leaves it.
struct Arguments(Vec<VARIANT>);

impl Drop for Arguments {
    fn drop(&mut self) {
        for value in &mut self.0 {
            // SAFETY: built by `owned`, and cleared only here
            unsafe {
                let _ = VariantClear(value);
            }
        }
    }
}

/// A `VARIANT` that frees its content.
struct Owned(VARIANT);

impl Owned {
    /// Hands the content to the caller, who has to clear it.
    fn into_raw(self) -> VARIANT {
        let value = ManuallyDrop::new(self);
        // SAFETY: `value` is never dropped, so the content has one owner
        unsafe { std::ptr::read(&value.0) }
    }
}

impl Drop for Owned {
    fn drop(&mut self) {
        // SAFETY: the value was built by us or filled in by the called object
        unsafe {
            let _ = VariantClear(&mut self.0);
        }
    }
}

/// `BSTR::from` gives a null pointer for an empty text, which DAO takes for a wrong password.
fn bstr(text: &str) -> BSTR {
    if text.is_empty() {
        // SAFETY: allocates a string of no characters, which the BSTR owns
        unsafe { SysAllocStringLen(Some(&[])) }
    } else {
        BSTR::from(text)
    }
}

fn owned(value: &Var<ComObject>) -> Result<Owned, String> {
    let mut variant = VARIANT::default();
    // SAFETY: each arm writes the union member that belongs to the type tag it sets
    unsafe {
        let inner = &mut *variant.Anonymous.Anonymous;
        let kind: VARENUM = match value {
            Var::Empty => VT_EMPTY,
            Var::Null => VT_NULL,
            Var::Missing => {
                inner.Anonymous.scode = DISP_E_PARAMNOTFOUND.0;
                VT_ERROR
            }
            Var::Bool(v) => {
                inner.Anonymous.boolVal = VARIANT_BOOL(if *v { -1 } else { 0 });
                VT_BOOL
            }
            Var::I4(v) => {
                inner.Anonymous.lVal = *v;
                VT_I4
            }
            Var::R4(v) => {
                inner.Anonymous.fltVal = *v;
                VT_R4
            }
            Var::R8(v) => {
                inner.Anonymous.dblVal = *v;
                VT_R8
            }
            Var::Date(v) => {
                inner.Anonymous.date = *v;
                VT_DATE
            }
            Var::Cy(v) => {
                inner.Anonymous.cyVal = CY { int64: *v };
                VT_CY
            }
            Var::Str(v) => {
                inner.Anonymous.bstrVal = ManuallyDrop::new(bstr(v));
                VT_BSTR
            }
            Var::Bytes(v) => {
                let length = u32::try_from(v.len()).map_err(|_| "value too large")?;
                let array = SafeArrayCreateVector(VT_UI1, 0, length);
                if array.is_null() {
                    return Err("out of memory".into());
                }
                let mut data = std::ptr::null_mut();
                SafeArrayAccessData(array, &mut data).map_err(|error| message(&error))?;
                std::ptr::copy_nonoverlapping(v.as_ptr(), data.cast::<u8>(), v.len());
                SafeArrayUnaccessData(array).map_err(|error| message(&error))?;
                inner.Anonymous.parray = array;
                VARENUM(VT_ARRAY.0 | VT_UI1.0)
            }
            Var::Object(object) => {
                inner.Anonymous.pdispVal = ManuallyDrop::new(Some(object.dispatch.clone()));
                VT_DISPATCH
            }
        };
        inner.vt = kind;
    }
    Ok(Owned(variant))
}

fn read(variant: &VARIANT) -> Result<Var<ComObject>, String> {
    // SAFETY: only the union member named by the type tag is read
    unsafe {
        let inner = &variant.Anonymous.Anonymous;
        let value = &inner.Anonymous;
        Ok(match inner.vt {
            VT_EMPTY => Var::Empty,
            VT_NULL => Var::Null,
            VT_BOOL => Var::Bool(value.boolVal.0 != 0),
            VT_I2 => Var::I4(value.iVal.into()),
            VT_I4 => Var::I4(value.lVal),
            VT_R4 => Var::R4(value.fltVal),
            VT_R8 => Var::R8(value.dblVal),
            VT_DATE => Var::Date(value.date),
            VT_CY => Var::Cy(value.cyVal.int64),
            VT_BSTR => Var::Str(String::from_utf16_lossy(&value.bstrVal)),
            VT_DISPATCH => match value.pdispVal.as_ref() {
                Some(dispatch) => Var::Object(ComObject::new(dispatch.clone())),
                None => Var::Empty,
            },
            other => return Err(format!("unexpected result type {}", other.0)),
        })
    }
}

impl ComObject {
    fn new(dispatch: IDispatch) -> Self {
        Self {
            dispatch,
            ids: Rc::default(),
        }
    }

    fn id(&self, name: &str) -> Result<i32, String> {
        if let Some(id) = self.ids.borrow().get(name) {
            return Ok(*id);
        }
        let wide: Vec<u16> = name.encode_utf16().chain([0]).collect();
        let names = [PCWSTR(wide.as_ptr())];
        let mut id = 0;
        // SAFETY: one terminated name and room for one id
        unsafe {
            self.dispatch
                .GetIDsOfNames(&GUID::zeroed(), names.as_ptr(), 1, LOCALE_USER_DEFAULT, &mut id)
                .map_err(|error| format!("{name}: {}", message(&error)))?;
        }
        self.ids.borrow_mut().insert(name.to_owned(), id);
        Ok(id)
    }

    fn invoke(&self, name: &str, flags: DISPATCH_FLAGS, args: &[Var<Self>]) -> Result<Var<Self>, String> {
        let id = self.id(name)?;
        // Automation takes the arguments last to first
        let mut arguments = Arguments(Vec::with_capacity(args.len()));
        for value in args.iter().rev() {
            arguments.0.push(owned(value)?.into_raw());
        }
        let mut put = DISPID_PROPERTYPUT;
        let is_put = flags == DISPATCH_PROPERTYPUT;
        let parameters = DISPPARAMS {
            rgvarg: arguments.0.as_mut_ptr(),
            rgdispidNamedArgs: if is_put { &mut put } else { std::ptr::null_mut() },
            cArgs: arguments.0.len() as u32,
            cNamedArgs: u32::from(is_put),
        };
        let mut result = Owned(VARIANT::default());
        let mut exception = EXCEPINFO::default();
        // SAFETY: all pointers live until the call returns
        let outcome = unsafe {
            self.dispatch.Invoke(
                id,
                &GUID::zeroed(),
                LOCALE_USER_DEFAULT,
                flags,
                &parameters,
                Some(&mut result.0),
                Some(&mut exception),
                None,
            )
        };
        if let Err(error) = outcome {
            let description = String::from_utf16_lossy(&exception.bstrDescription);
            return Err(
                if error.code() == HRESULT(DISP_E_EXCEPTION.0) && !description.is_empty() {
                    description
                } else {
                    format!("{name}: {}", message(&error))
                },
            );
        }
        read(&result.0)
    }
}

impl Object for ComObject {
    fn get(&self, name: &str, args: &[Var<Self>]) -> Result<Var<Self>, String> {
        let flags = DISPATCH_FLAGS(DISPATCH_PROPERTYGET.0 | DISPATCH_METHOD.0);
        self.invoke(name, flags, args)
    }

    fn put(&self, name: &str, value: Var<Self>) -> Result<(), String> {
        self.invoke(name, DISPATCH_PROPERTYPUT, &[value]).map(drop)
    }

    fn call(&self, name: &str, args: &[Var<Self>]) -> Result<Var<Self>, String> {
        self.invoke(name, DISPATCH_METHOD, args)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Against the scripting dictionary, which Windows and Wine bring along.
    #[test]
    fn passes_values_through_automation() {
        let dictionary = create("Scripting.Dictionary").expect("dictionary");
        let values = [
            Var::Bool(true),
            Var::I4(-7),
            Var::R4(1.5),
            Var::R8(1e300),
            Var::Date(45_000.25),
            Var::Cy(-123_400),
            Var::Str("Grüße".into()),
            Var::Null,
        ];
        for (index, value) in values.iter().enumerate() {
            let key = Var::I4(index as i32);
            dictionary.call("Add", &[key.clone(), value.clone()]).expect("add");
            let back = dictionary.get("Item", &[key]).expect("item");
            assert_eq!(format!("{:?}", Shown(&back)), format!("{:?}", Shown(value)));
        }
        assert!(matches!(dictionary.get("Count", &[]), Ok(Var::I4(8))));
        let bytes = dictionary.call("Add", &[Var::Str("bytes".into()), Var::Bytes(vec![1, 2, 3])]);
        assert!(bytes.is_ok());
        assert!(dictionary.call("Nonsense", &[]).is_err());
        assert!(create("No.Such.Object").is_err());
    }

    #[test]
    fn gives_an_empty_text_its_own_string() {
        let value = owned(&Var::Str(String::new())).expect("string");
        // SAFETY: the variant holds the string just built
        let pointer = unsafe { value.0.Anonymous.Anonymous.Anonymous.bstrVal.as_ptr() };
        assert!(!pointer.is_null());
    }

    struct Shown<'a>(&'a Var<ComObject>);

    impl std::fmt::Debug for Shown<'_> {
        fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            match self.0 {
                Var::Empty => write!(f, "Empty"),
                Var::Null => write!(f, "Null"),
                Var::Missing => write!(f, "Missing"),
                Var::Bool(v) => write!(f, "{v}"),
                Var::I4(v) => write!(f, "{v}"),
                Var::R4(v) => write!(f, "{v}f"),
                Var::R8(v) => write!(f, "{v}d"),
                Var::Date(v) => write!(f, "date {v}"),
                Var::Cy(v) => write!(f, "cy {v}"),
                Var::Str(v) => write!(f, "{v}"),
                Var::Bytes(v) => write!(f, "{v:?}"),
                Var::Object(_) => write!(f, "object"),
            }
        }
    }
}
